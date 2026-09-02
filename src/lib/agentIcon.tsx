/**
 * An agent's own face, wherever one is drawn.
 *
 * Its own module rather than a corner of `main.tsx`, so the Schedule cards can draw one
 * without importing the page they are mounted by — and rather than a corner of the
 * design system, which must not reach for the API client.
 */

import { useEffect, useState } from "react";
import { Avatar } from "../components/ui";
import { blobUrl } from "./api";

/** The face an agent has been given, if any. */
export type AgentIcon =
  | { kind: "emoji"; emoji: string }
  | { kind: "image"; media_type: string; version: string };

/** What drawing one needs to know: enough of an agent, and no more. */
export type IconBearer = { name: string; agent_id: string; icon?: AgentIcon | null };

/**
 * Pictures already fetched, by agent and version.
 *
 * Module-level and never evicted while the tab lives: an icon is a few kilobytes, every
 * screen draws the same handful, and a poll that re-renders the fleet must not re-fetch
 * them. A new version is a different key, so changing an agent's picture shows up at
 * once without anything having to be invalidated.
 */
const ICON_URLS = new Map<string, Promise<string>>();

function iconUrl(agentId: string, version: string): Promise<string> {
  const key = `${agentId}:${version}`;
  let pending = ICON_URLS.get(key);
  if (!pending) {
    pending = blobUrl(`/agents/${agentId}/icon`).catch((exception) => { ICON_URLS.delete(key); throw exception; });
    ICON_URLS.set(key, pending);
  }
  return pending;
}

/** An agent's own face where there is one, its initials where there is not. */
export function AgentAvatar({ agent, size }: {
  agent?: IconBearer | null;
  size?: "xs" | "sm" | "md" | "lg";
}) {
  const icon = agent?.icon ?? null;
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!agent || icon?.kind !== "image") { setSrc(""); return; }
    let live = true;
    iconUrl(agent.agent_id, icon.version).then((url) => { if (live) setSrc(url); }).catch(() => undefined);
    return () => { live = false; };
  }, [agent?.agent_id, icon?.kind === "image" ? icon.version : ""]);
  if (!agent) return <Avatar name="?" size={size} />;
  // Until the picture arrives the initials stand in, rather than a hole the size of one.
  return <Avatar
    name={agent.name}
    size={size}
    icon={icon?.kind === "emoji" ? { emoji: icon.emoji } : src ? { src } : null}
  />;
}

