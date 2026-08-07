#!/usr/bin/env node
/**
 * Run a command, mirroring its output to the terminal and to a size-rotated log file.
 *
 *   node scripts/with-logfile.mjs ./node_modules/.bin/vite
 *
 * Vite logs to the console and nothing else, and Node has no rotating file stream in the
 * standard library, so the rotation the backend and the agent get from Python's
 * RotatingFileHandler is reproduced here:
 *
 *   ZIDANE_WEB_LOG_FILE        path, relative to the package root  (default logs/web.log)
 *   ZIDANE_WEB_LOG_MAX_MB      rotate past this size               (default 50)
 *   ZIDANE_WEB_LOG_FILE_COUNT  files kept, live one included       (default 5)
 *
 * The file gets timestamped, ANSI-stripped lines; the terminal keeps its colours.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Minimal `.env` reader, mirroring the precedence vite.config.ts gets from `loadEnv`:
 * the real environment beats `.env.local`, which beats `.env`. Without this, settings
 * that work for the vite config would silently not work for the log file.
 */
function loadDotEnv() {
  const fromFiles = new Map();
  // Later files win over earlier ones, so read .env before .env.local.
  for (const name of [".env", ".env.local"]) {
    let text;
    try {
      text = fs.readFileSync(path.join(root, name), "utf8");
    } catch {
      continue; // absent is the normal case
    }
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*(?:export\s+)?(ZIDANE_[A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
      if (match) fromFiles.set(match[1], match[2].trim().replace(/^(['"])(.*)\1$/, "$2"));
    }
  }
  for (const [key, value] of fromFiles) {
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadDotEnv();

function envInt(name, fallback) {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const logPath = path.resolve(root, process.env.ZIDANE_WEB_LOG_FILE || "logs/web.log");
const maxBytes = envInt("ZIDANE_WEB_LOG_MAX_MB", 50) * 1024 * 1024;
const fileCount = envInt("ZIDANE_WEB_LOG_FILE_COUNT", 5);
const backups = Math.max(0, fileCount - 1);

fs.mkdirSync(path.dirname(logPath), { recursive: true });

let fd = fs.openSync(logPath, "a");
let size = fs.fstatSync(fd).size;

function rotate() {
  fs.closeSync(fd);
  // Drop the oldest, shift the rest down: web.log.3 -> web.log.4, ... web.log -> web.log.1
  if (backups === 0) {
    fs.truncateSync(logPath, 0);
  } else {
    fs.rmSync(`${logPath}.${backups}`, { force: true });
    for (let i = backups - 1; i >= 1; i--) {
      if (fs.existsSync(`${logPath}.${i}`)) fs.renameSync(`${logPath}.${i}`, `${logPath}.${i + 1}`);
    }
    fs.renameSync(logPath, `${logPath}.1`);
  }
  fd = fs.openSync(logPath, "a");
  size = 0;
}

function writeLine(line) {
  const record = Buffer.from(`${new Date().toISOString()} ${line}\n`, "utf8");
  // Rotate before the write, so a file never exceeds the limit mid-line.
  if (size > 0 && size + record.length > maxBytes) rotate();
  fs.writeSync(fd, record);
  size += record.length;
}

// Built from a string so no control character sits in the source. Covers colour codes
// and the cursor moves vite emits while redrawing its startup banner.
const ANSI = new RegExp("\\u001b\\[[0-9;?]*[a-zA-Z]", "g");

/** Mirrors a child stream to `out`, and writes whole lines to the log file. */
function tee(stream, out) {
  let pending = "";
  stream.on("data", (chunk) => {
    out.write(chunk);
    pending += chunk.toString("utf8");
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? "";
    for (const line of lines) {
      const clean = line.replace(ANSI, "").trimEnd();
      if (clean) writeLine(clean);
    }
  });
  stream.on("end", () => {
    const clean = pending.replace(ANSI, "").trim();
    if (clean) writeLine(clean);
    pending = "";
  });
}

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error("usage: node scripts/with-logfile.mjs <command> [args...]");
  process.exit(2);
}

writeLine(`--- zidane-web: ${[command, ...args].join(" ")} ---`);

const child = spawn(command, args, { cwd: root, stdio: ["inherit", "pipe", "pipe"] });
tee(child.stdout, process.stdout);
tee(child.stderr, process.stderr);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("error", (error) => {
  writeLine(`failed to start ${command}: ${error.message}`);
  console.error(error.message);
  process.exit(1);
});
// "close" rather than "exit": it fires once the child's stdio has drained, so the last
// lines are written before the descriptor goes away.
child.on("close", (code, signal) => {
  writeLine(`--- exited (${signal ?? code}) ---`);
  fs.closeSync(fd);
  process.exit(signal ? 1 : (code ?? 0));
});
