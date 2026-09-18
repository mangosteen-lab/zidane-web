/**
 * Direct-chat transcript, rebuilt from the agent events the control plane stores.
 */

export type Turn = {
  delivery_id: string; prompt: string; answer: string; status: string; error?: string; created: number;
  /** Which agent is answering, where the feed mixes several — a room's does. */
  agent_id?: string;
  /**
   * What the run has been doing, for a reader waiting on one that is taking a while.
   * A long task can go minutes without writing a word, and the tool stream is the only
   * evidence it is alive — so the newest step is kept, with when it started and how many
   * there have been, and `activity` is when anything last happened at all.
   */
  steps: number;
  tool?: string;
  tool_at?: number;
  activity: number;
};

/**
 * Rebuild the conversation from the agent's stored events on every poll.
 *
 * The panel unmounts whenever another agent section is opened, so nothing may live only
 * in component state; the server keeps both the prompt and the streamed reply. Passing a
 * conversation id keeps the view to the turns the agent's current Pi session can see.
 */
/** The tool a step is of, from the Pi event the agent redacted and passed on. */
function toolName(detail: any): string {
  const name = detail?.toolName ?? detail?.tool?.name ?? detail?.toolCall?.name ?? detail?.name;
  return typeof name === "string" && name.length <= 60 ? name : "";
}

export function conversationFromEvents(events: any[], conversationId?: string): Turn[] {
  const turns = new Map<string, Turn>();
  for (const event of events) {
    const id = String(event.delivery_id ?? "");
    if (!id) continue;
    // Every turn of one conversation shares its id; a reset starts a new one.
    if (conversationId && String(event.conversation_id ?? "") !== conversationId) continue;
    const at = Number(event.created ?? 0);
    const blank = (): Turn => ({ delivery_id: id, prompt: "", answer: "", status: "running", created: at, steps: 0, activity: at });
    if (event.type === "PROMPT_SENT") {
      turns.set(id, { ...blank(), prompt: String(event.text ?? "") });
    } else if (event.type === "PROMPT_EVENT" && event.event === "text") {
      const turn = turns.get(id) ?? blank();
      turn.answer += String(event.text ?? "");
      turns.set(id, turn);
    } else if (event.type === "PROMPT_EVENT" && event.event === "tool") {
      // Only the newest step is kept: what is being done now answers "is it stuck?",
      // and a scrolling list of everything it has ever done does not.
      const turn = turns.get(id) ?? blank();
      const tool = toolName(event.detail);
      turn.steps += 1;
      if (tool && tool !== turn.tool) { turn.tool = tool; turn.tool_at = at; }
      turns.set(id, turn);
    } else if (event.type === "PROMPT_DONE") {
      const turn = turns.get(id) ?? blank();
      turn.status = String(event.status ?? "completed");
      turn.error = event.error ? String(event.error) : undefined;
      // A reply that streamed no text still has its final text on the done event.
      if (!turn.answer && event.final_text) turn.answer = String(event.final_text);
      turns.set(id, turn);
    } else if (event.type === "BUSY" && turns.has(id)) {
      turns.get(id)!.status = "busy";
    }
    const turn = turns.get(id);
    if (turn) {
      if (event.agent_id) turn.agent_id = String(event.agent_id);
      // Anything at all from this run is a sign of life, whatever kind of event it was.
      if (at > turn.activity) turn.activity = at;
    }
  }
  return [...turns.values()].sort((left, right) => left.created - right.created);
}
