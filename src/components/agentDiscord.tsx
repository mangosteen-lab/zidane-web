import { FormEvent, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "./toast";
import { CheckField, ErrorNotice, Field, SectionHeader, SkeletonRows, Spinner, StatusBadge, useConfirm } from "./ui";

type DiscordBinding = {
  bot_name: string;
  discord_user_id: string;
  discord_channel_id: string;
  /** Also post what the agent says in web chat — replies and events — to the DM. */
  mirror_web?: boolean;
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
  const [channelId, setChannelId] = useState<string>();
  const [savingChannel, setSavingChannel] = useState(false);
  const [savingMirror, setSavingMirror] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const toast = useToast();
  const confirm = useConfirm(setActionError);
  const busy = saving || savingChannel || savingMirror || confirm.busy;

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
  const savedChannel = binding?.discord_channel_id ?? "";
  const discordChannelId = channelId ?? savedChannel;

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

  async function saveChannel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingChannel(true);
    setActionError(null);
    try {
      setSettings(await api.patch<DiscordSettings>(path, { discord_channel_id: discordChannelId }));
      setChannelId(undefined);
      toast(discordChannelId ? "Discord channel saved" : "Discord channel disabled");
    } catch (error) {
      setActionError(error);
    } finally {
      setSavingChannel(false);
    }
  }

  async function saveMirror(next: boolean) {
    setSavingMirror(true);
    setActionError(null);
    try {
      setSettings(await api.patch<DiscordSettings>(path, { mirror_web: next }));
      toast(next ? "Web chat will also post to your Discord DM" : "Web chat stays in Zidane");
    } catch (error) {
      setActionError(error);
    } finally {
      setSavingMirror(false);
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
        setChannelId(undefined);
        toast("Discord bot disconnected");
      },
    });
  }

  return <>
    <SectionHeader
      title="Discord"
      description="Chat with this agent in Discord DMs or a server text channel."
      actions={binding && <StatusBadge {...statuses[binding.status]} />}
    />
    <ErrorNotice error={loadError} title="Unable to load Discord settings." />
    <ErrorNotice error={actionError} />
    {!settings && !loadError && <SkeletonRows columns={1} rows={2} />}
    {settings && <>
      {binding && <>
        <p>Bot <strong>{binding.bot_name}</strong></p>
        <p className="muted small">In Discord, send <code>!new</code> to start fresh, <code>!threads</code> to list recent conversations, or <code>!resume &lt;id&gt;</code> to switch back.</p>
      </>}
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
      {binding && <div className="field-wide">
        <CheckField
          label="Also post web chat to my Discord DM"
          checked={Boolean(binding.mirror_web)}
          disabled={busy}
          onChange={(next) => void saveMirror(next)}
        />
        <p className="field-help">What this agent says in Zidane web chat, its scheduled-run reports and its alerts also arrive in your DM, each named by its conversation. Send <code>!resume &lt;id&gt;</code> to answer one from Discord. Rooms are not included.</p>
      </div>}
      {binding && <form className="form-grid" onSubmit={saveChannel}>
        <Field label="Discord text channel ID" wide
          help="Optional. In Discord Developer Mode, right-click the text channel and choose Copy Channel ID. Enable Message Content Intent for the bot and give it permission to create and send messages in public threads. Replies are visible to people who can see the channel.">
          <input type="text" inputMode="numeric" placeholder="Leave blank for DM-only chat"
            value={discordChannelId} pattern="[1-9][0-9]{0,18}"
            onChange={(event) => setChannelId(event.target.value.trim())} disabled={busy} />
        </Field>
        <div className="form-actions field-wide">
          <button className="btn-secondary" type="submit" disabled={busy || discordChannelId === savedChannel}>
            {savingChannel ? <><Spinner /> Saving…</> : "Save channel"}
          </button>
        </div>
      </form>}
    </>}
    {confirm.dialog}
  </>;
}
