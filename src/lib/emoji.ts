/**
 * A picker's worth of emoji, and nothing more.
 *
 * A full Unicode set is a megabyte of data and a dependency; what a conversation with a
 * build agent actually reaches for is a couple of hundred. Each entry carries the
 * keywords someone would type to find it, so the search box works on meaning rather than
 * on the official name — "ok" finds 👍, "ship" finds 🚀.
 */

export type EmojiGroup = { name: string; items: [string, string][] };

export const EMOJI: EmojiGroup[] = [
  {
    name: "Reactions",
    items: [
      ["👍", "thumbsup yes ok approve like +1"],
      ["👎", "thumbsdown no reject dislike -1"],
      ["👌", "ok perfect fine"],
      ["🙏", "please thanks thankyou pray"],
      ["👏", "clap applause welldone"],
      ["🙌", "hooray celebrate raise praise"],
      ["🤝", "handshake deal agree"],
      ["✋", "stop wait hand"],
      ["👀", "eyes looking watching review"],
      ["💪", "strong muscle effort"],
      ["🫡", "salute acknowledged onit"],
      ["🤞", "fingerscrossed hope luck"],
    ],
  },
  {
    name: "Status",
    items: [
      ["✅", "check done complete pass green tick"],
      ["❌", "cross fail no error red"],
      ["⚠️", "warning caution careful"],
      ["🚨", "alert incident urgent siren"],
      ["🛑", "stop halt blocked"],
      ["⏳", "waiting pending hourglass slow"],
      ["⏰", "alarm time schedule cron"],
      ["🔴", "red down failing offline"],
      ["🟡", "yellow amber degraded partial"],
      ["🟢", "green up healthy online passing"],
      ["🔵", "blue running info"],
      ["⚪", "white idle unknown neutral"],
    ],
  },
  {
    name: "Work",
    items: [
      ["🚀", "ship deploy release launch fast"],
      ["🐛", "bug defect issue"],
      ["🔥", "fire hot broken urgent"],
      ["🔧", "wrench fix tool repair"],
      ["🛠️", "tools build maintenance"],
      ["🧪", "test experiment lab qa"],
      ["🧹", "cleanup sweep tidy chore"],
      ["📦", "package build artifact release"],
      ["🔍", "search find inspect magnify"],
      ["📊", "chart metrics report data"],
      ["📈", "up growth increase trend"],
      ["📉", "down decrease drop regression"],
      ["📝", "note write doc memo"],
      ["📋", "clipboard list copy plan"],
      ["🔗", "link url reference"],
      ["📌", "pin important keep"],
      ["🗓️", "calendar schedule date"],
      ["🧵", "thread conversation"],
      ["💾", "save disk storage"],
      ["🖥️", "server machine host"],
      ["🔐", "lock secret secure credential"],
      ["🔑", "key token credential access"],
      ["⚙️", "settings config gear"],
      ["🤖", "robot agent bot automation"],
    ],
  },
  {
    name: "People",
    items: [
      ["🙂", "smile happy fine"],
      ["😀", "grin happy joy"],
      ["😄", "laugh happy glad"],
      ["😅", "sweat nervous phew"],
      ["😂", "lol laughing tears funny"],
      ["🤣", "rofl laughing hilarious"],
      ["😉", "wink joking"],
      ["😊", "blush pleased warm"],
      ["🥳", "party celebrate release"],
      ["😎", "cool sunglasses smooth"],
      ["🤔", "thinking hmm consider question"],
      ["😐", "neutral meh flat"],
      ["😕", "confused unsure"],
      ["😬", "grimace awkward yikes"],
      ["😳", "shocked surprised oops"],
      ["😱", "scream panic bad"],
      ["😴", "sleep idle tired"],
      ["🤯", "mindblown wow shocked"],
      ["🥲", "smiletear bittersweet"],
      ["😭", "crying sad broken"],
      ["😤", "frustrated determined"],
      ["🤦", "facepalm ugh obviously"],
      ["🤷", "shrug dunno whatever"],
      ["🫠", "melting overwhelmed"],
    ],
  },
  {
    name: "Symbols",
    items: [
      ["❤️", "heart love"],
      ["💯", "hundred perfect agree"],
      ["✨", "sparkles new shiny polish"],
      ["⭐", "star favourite good"],
      ["🎉", "tada celebrate launch party"],
      ["💡", "idea lightbulb suggestion"],
      ["❓", "question ask unknown"],
      ["❗", "exclamation important"],
      ["➡️", "right arrow next"],
      ["⬅️", "left arrow back"],
      ["🔁", "repeat retry loop again"],
      ["♻️", "recycle refresh reuse"],
      ["🕐", "clock time hour"],
      ["☕", "coffee break"],
      ["🍕", "pizza food lunch"],
      ["🎯", "target goal aim hit"],
    ],
  },
];

/** Every emoji, flat, in picker order. */
export const ALL_EMOJI: [string, string][] = EMOJI.flatMap((group) => group.items);

/**
 * The emoji whose keywords start with the query.
 *
 * Prefix rather than substring: "on" should find "online", not every emoji with "on"
 * buried in a word, and a short query is the common case in a picker.
 */
export function searchEmoji(query: string): [string, string][] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return ALL_EMOJI.filter(([symbol, keywords]) =>
    symbol === needle || keywords.split(" ").some((word) => word.startsWith(needle)),
  );
}

/** The word a picker shows under the cursor, for a tooltip. */
export function emojiLabel(keywords: string): string {
  return keywords.split(" ")[0];
}
