import { useEffect, useRef, useState } from "react";
import { api, streamSSE } from "../lib/api";
import type { Chat as ChatRecord, ChatSummary } from "../lib/types";
import { Banner, Empty, ErrorBanner, relative } from "../components/common";

export default function Chat() {
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [chat, setChat] = useState<ChatRecord | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [streamed, setStreamed] = useState("");
  const logRef = useRef<HTMLDivElement>(null);

  async function loadChats() {
    try {
      const result = await api.get<{ items: ChatSummary[] }>("/chats");
      setChats(result.items);
      return result.items;
    } catch (exc) {
      setError(exc);
      return [];
    }
  }

  useEffect(() => {
    loadChats();
  }, []);

  useEffect(() => {
    const box = logRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [chat, streamed]);

  async function open(chatId: string) {
    setError(null);
    setStreamed("");
    setChat(await api.get<ChatRecord>(`/chats/${chatId}`));
  }

  async function newChat() {
    const created = await api.post<ChatRecord>("/chats", {});
    await loadChats();
    setChat(created);
  }

  async function send() {
    if (!draft.trim()) return;
    setError(null);
    let active = chat;
    if (!active) {
      active = await api.post<ChatRecord>("/chats", {});
      setChat(active);
    }
    const text = draft;
    setDraft("");
    setBusy(true);
    setStreamed("");

    // Optimistically show the user's turn; the reload after the stream replaces it with
    // the persisted record.
    setChat({ ...active, messages: [...active.messages, { role: "user", content: text }] });

    await new Promise<void>((resolve) => {
      streamSSE(
        `/chats/${active!.chat_id}/messages`,
        (event) => handleEvent(event),
        () => resolve(),
      );
      // The POST body cannot ride on the SSE GET; send it and let the stream carry the
      // response.
      fetch(`/api/v1/chats/${active!.chat_id}/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("zidane.access")}`,
        },
        body: JSON.stringify({ text }),
      })
        .then(async (response) => {
          if (!response.body) return resolve();
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const frames = buffer.split("\n\n");
            buffer = frames.pop() ?? "";
            for (const frame of frames) {
              for (const line of frame.split("\n")) {
                if (line.startsWith("data:")) {
                  try { handleEvent(JSON.parse(line.slice(5).trim())); } catch { /* keepalive */ }
                }
              }
            }
          }
          resolve();
        })
        .catch((exc) => { setError(exc); resolve(); });
    });

    setBusy(false);
    setStreamed("");
    await open(active.chat_id);
    await loadChats();
  }

  function handleEvent(event: any) {
    if (event.type === "assistant") setStreamed((prev) => prev + (event.text ?? ""));
    else if (event.type === "tool_use") setStreamed((prev) => prev + `\n⚙ ${event.name}\n`);
    else if (event.type === "error") setError(new Error(event.message));
  }

  async function decide(approve: boolean) {
    if (!chat?.pending_approval) return;
    setBusy(true);
    try {
      await fetch(`/api/v1/chats/${chat.chat_id}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("zidane.access")}`,
        },
        body: JSON.stringify({
          tool_call_id: chat.pending_approval.tool_call_id, approve,
        }),
      });
      await open(chat.chat_id);
    } catch (exc) {
      setError(exc);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Assistant</h1>
          <div className="sub">
            Ask it to build, run or troubleshoot. Changes need your approval first.
          </div>
        </div>
        <button onClick={newChat}>New chat</button>
      </div>

      <ErrorBanner error={error} />

      <div className="split" style={{ gridTemplateColumns: "220px 1fr" }}>
        <div className="card" style={{ maxHeight: "70vh", overflow: "auto" }}>
          {chats.length === 0 ? (
            <div className="muted small">No conversations yet.</div>
          ) : (
            chats.map((summary) => (
              <div
                key={summary.chat_id}
                className="nav-link"
                style={{
                  cursor: "pointer",
                  color: chat?.chat_id === summary.chat_id ? "var(--text)" : undefined,
                }}
                onClick={() => open(summary.chat_id)}
              >
                <div className="small">{summary.title || "(untitled)"}</div>
                <div className="small muted">
                  {relative(summary.updated_at)}
                  {summary.awaiting_approval && " · needs approval"}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="chat">
          <div className="chat-log" ref={logRef}>
            {!chat && <Empty>Start a conversation.</Empty>}
            {chat?.messages
              .filter((message) => message.role !== "tool" || message.is_error)
              .map((message, index) => (
                <div key={index} className={`msg ${message.role}`}>
                  {message.content ||
                    (message.tool_calls?.length
                      ? message.tool_calls.map((call) => `⚙ ${call.name}`).join("\n")
                      : "")}
                </div>
              ))}
            {streamed && <div className="msg assistant">{streamed}</div>}

            {chat?.pending_approval && (
              <div className="msg assistant approval" style={{ maxWidth: "100%" }}>
                <Banner kind="warn">
                  Approval required: <b>{chat.pending_approval.name}</b>
                </Banner>
                <div className="small muted">{chat.pending_approval.summary}</div>
                {chat.pending_approval.diff && (
                  <pre>{chat.pending_approval.diff}</pre>
                )}
                {!chat.pending_approval.diff && (
                  <pre>{JSON.stringify(chat.pending_approval.input, null, 2)}</pre>
                )}
                <div className="row">
                  <button className="primary" disabled={busy}
                          onClick={() => decide(true)}>
                    Approve
                  </button>
                  <button disabled={busy} onClick={() => decide(false)}>Reject</button>
                </div>
              </div>
            )}
          </div>

          <div className="chat-input">
            <textarea
              className="grow"
              placeholder="e.g. why did last night's nightly-aba run fail?"
              value={draft}
              disabled={busy}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
              }}
            />
            <button className="primary" disabled={busy || !draft.trim()} onClick={send}>
              {busy ? "…" : "Send"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
