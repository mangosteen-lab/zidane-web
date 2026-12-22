/**
 * Which provider login method the console should offer first.
 *
 * A provider that supports both asks the agent to choose: a browser login, or a
 * headless one. The browser login binds a callback server on the *agent's* host and
 * sends the provider a `http://localhost:<port>/callback` redirect — so it completes
 * only when the browser and the agent are the same machine. From this console they
 * never are: every agent it can reach is somewhere else, usually in a container, and
 * the person following that link lands on a port on their own laptop with nothing
 * behind it.
 *
 * So the headless method is the default here, and the browser one stays in the list
 * for an agent somebody happens to be sitting in front of. Pi owns the options; this
 * only decides which is preselected.
 */

export type LoginMethodOption = { id: string; label: string; description?: string };

/**
 * The ids Pi uses for a login that needs no callback to this browser: Anthropic's
 * copy-the-code and OpenAI Codex's device code. Matched by id so the choice is exact,
 * with the label as a fallback — both are labelled "(headless)", which is how a
 * provider added later lands on the right default without this list being edited.
 */
const HEADLESS_METHOD_IDS = ["copy_code", "device_code"];

/** The headless option among these, if there is one. */
export function headlessLoginMethod(
  options: LoginMethodOption[] | undefined,
): LoginMethodOption | undefined {
  return (options ?? []).find((option) => HEADLESS_METHOD_IDS.includes(option.id))
    ?? (options ?? []).find((option) => /headless/i.test(option.label));
}

/**
 * The option to preselect: the headless one, else the provider's own first choice.
 *
 * Returns "" for a prompt with no options, which is not a selection the caller should
 * send — a select with nothing in it is a prompt we do not understand.
 */
export function preferredLoginMethod(options: LoginMethodOption[] | undefined): string {
  return (headlessLoginMethod(options) ?? options?.[0])?.id ?? "";
}
