/**
 * Direct-chat transcript, rebuilt from the agent events the control plane stores.
 */

export type Turn = {
  delivery_id: string; prompt: string; answer: string; status: string; error?: string; created: number;
  /** Which agent is answering, where the feed mixes several — a room's does. */
  agent_id?: string;
};

/**
 * Rebuild the conversation from the agent's stored events on every poll.
 *
 * The panel unmounts whenever another agent section is opened, so nothing may live only
 * in component state; the server keeps both the prompt and the streamed reply. Passing a
 * conversation id keeps the view to the turns the agent's current Pi session can see.
 */
export function conversationFromEvents(events: any[], conversationId?: string): Turn[] {
  const turns = new Map<string, Turn>();
  for (const event of events) {
    const id = String(event.delivery_id ?? "");
    if (!id) continue;
    // Every turn of one conversation shares its id; a reset starts a new one.
    if (conversationId && String(event.conversation_id ?? "") !== conversationId) continue;
    if (event.type === "PROMPT_SENT") {
      turns.set(id, { delivery_id: id, prompt: String(event.text ?? ""), answer: "", status: "running", created: Number(event.created ?? 0) });
    } else if (event.type === "PROMPT_EVENT" && event.event === "text") {
      const turn = turns.get(id) ?? { delivery_id: id, prompt: "", answer: "", status: "running", created: Number(event.created ?? 0) };
      turn.answer += String(event.text ?? "");
      turns.set(id, turn);
    } else if (event.type === "PROMPT_DONE") {
      const turn = turns.get(id) ?? { delivery_id: id, prompt: "", answer: "", status: "running", created: Number(event.created ?? 0) };
      turn.status = String(event.status ?? "completed");
      turn.error = event.error ? String(event.error) : undefined;
      // A reply that streamed no text still has its final text on the done event.
      if (!turn.answer && event.final_text) turn.answer = String(event.final_text);
      turns.set(id, turn);
    } else if (event.type === "BUSY" && turns.has(id)) {
      turns.get(id)!.status = "busy";
    }
    if (event.agent_id && turns.has(id)) turns.get(id)!.agent_id = String(event.agent_id);
  }
  return [...turns.values()].sort((left, right) => left.created - right.created);
}
