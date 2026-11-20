import { FormEvent, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "./toast";
import { ErrorNotice, Field, SectionHeader, SkeletonRows, Spinner, StatusBadge, useConfirm } from "./ui";

type DiscordBinding = {
  bot_name: string;
  discord_user_id: string;
  status: "connected" | "connecting" | "disconnected";
};
type DiscordSettings = { binding: DiscordBinding | null };

const statuses = {
  connected: { tone: "ok", label: "Connected" },
  connecting: { tone: "neutral", label: "Connecting" },
  disconnected: { tone: "warn", label: "Disconnected" },
} as const;

export function AgentDiscord({ agentId }: { agentId: string }) {
  const path = `/agents/${encodeURIComponent(agentId)}/discord`;
  const [settings, setSettings] = useState<DiscordSettings | null>(null);
  const [botToken, setBotToken] = useState("");
  const [userId, setUserId] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const toast = useToast();
  const confirm = useConfirm(setActionError);
  const busy = saving || confirm.busy;

  useEffect(() => {
    if (busy) return;
    let active = true;
    const load = async () => {
      try {
        const result = await api.get<DiscordSettings>(path);
        if (active) {
          setSettings(result);
          setLoadError(null);
        }
      } catch (error) {
        if (active) setLoadError(error);
      }
    };
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 4000);
    return () => { active = false; clearInterval(timer); };
  }, [busy, path]);

  const binding = settings?.binding;
  const discordUserId = userId ?? binding?.discord_user_id ?? "";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setActionError(null);
    try {
      const result = await api.put<DiscordSettings>(path, {
        bot_token: botToken.trim(),
        discord_user_id: discordUserId.trim(),
      });
      setSettings(result);
      setBotToken("");
      setUserId(undefined);
      toast(binding ? "Discord binding updated" : "Discord bot saved");
    } catch (error) {
      setActionError(error);
    } finally {
      setSaving(false);
    }
  }

  function disconnect() {
    confirm.ask({
      title: "Disconnect Discord bot?",
      blurb: "The bot will stop relaying messages for this agent. Existing Zidane chat history is kept.",
      confirm: "Disconnect",
      run: async () => {
        setActionError(null);
        setSettings(await api.del<DiscordSettings>(path));
        setBotToken("");
        setUserId(undefined);
        toast("Discord bot disconnected");
      },
    });
  }

  return <>
    <SectionHeader
      title="Discord"
      description="Connect a bot so you can chat with this agent through Discord DMs."
      actions={binding && <StatusBadge {...statuses[binding.status]} />}
    />
    <ErrorNotice error={loadError} title="Unable to load Discord settings." />
    <ErrorNotice error={actionError} />
    {!settings && !loadError && <SkeletonRows columns={1} rows={2} />}
    {settings && <>
      {binding && <p>Bot <strong>{binding.bot_name}</strong></p>}
      <form className="form-grid" onSubmit={save}>
        <Field label={binding ? "Bot token for this update" : "Bot token"} wide
          help={<><a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer">Discord Developer Portal</a> → your application → Bot. Install the bot on a server you share.</>}>
          <input type="password" autoComplete="new-password" value={botToken} maxLength={256}
            onChange={(event) => setBotToken(event.target.value)} required disabled={busy} />
        </Field>
        <Field label="Your Discord user ID" wide help="Enable Developer Mode in Discord, then right-click your profile and choose Copy User ID. Only this Discord user can prompt the agent.">
          <input type="text" inputMode="numeric" value={discordUserId} pattern="[1-9][0-9]{0,18}"
            onChange={(event) => setUserId(event.target.value.trim())} required disabled={busy} />
        </Field>
        <div className="form-actions field-wide">
          <button className="btn-primary" type="submit" disabled={busy || !botToken.trim() || !discordUserId}>
            {saving ? <><Spinner /> Saving…</> : binding ? "Update binding" : "Connect bot"}
          </button>
          {binding && <button className="btn-secondary" type="button" onClick={disconnect} disabled={busy}>Disconnect</button>}
        </div>
      </form>
    </>}
    {confirm.dialog}
  </>;
}
