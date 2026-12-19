/** Server-supplied "partner" pages for the Body Smart (WBS13).
 *
 * Traced in stock firmware 1311 (see firmware/wbs13/v1311/README.md, "Custom
 * Pages"). A `/v2/screen` `getbydeviceid` entry with `src` 2 carries its own
 * text in `cont[]`: `{style, msg}` lines of up to 15 UTF-8 bytes, which the
 * scale draws in capitals. Text styles 1, 2 and 3 together make a three-line
 * page, confirmed on hardware. Pictures are not used: every attempt to send
 * one made the scale reject the whole reply.
 */

/** Cut text to the scale's 15-byte line without splitting a UTF-8 character. */
export function pageLine(text: string): string {
  const encoder = new TextEncoder();
  let line = "";
  for (const ch of text.replace(/[\u0000-\u001f\u007f"\\]/g, " ").trim()) {
    if (encoder.encode(line + ch).length > 15) break;
    line += ch;
  }
  return line.trim();
}

/** Per-user message pages from `YOW_WBS13_MESSAGE`. Entries are separated by
 * ";". Each is "First name: line|line|line", or just the lines for everyone
 * without an entry of their own. `{name}` stands for the user's first name.
 * A page has up to three lines. */
export function messageLines(config: string, name: string): string[] {
  let everyone: string | null = null;
  for (const entry of config.split(";")) {
    const m = /^\s*([^:|]+):(.*)$/s.exec(entry);
    if (!m) everyone ??= entry;
    else if (m[1].trim().toLowerCase() === name.trim().toLowerCase())
      return lines(m[2], name);
  }
  return everyone === null ? [] : lines(everyone, name);
}
const lines = (text: string, name: string) =>
  text
    .split("|")
    .map((part) => pageLine(part.replaceAll("{name}", name)))
    .filter(Boolean)
    .slice(0, 3);

/** A `/v2/screen` list entry for a three-line message page, or null without
 * any text. Fewer lines are centred or padded with blank ones, as the scale
 * only draws the page when all three text styles are present. */
export function messagePage(
  userId: number,
  rank: number,
  text: string[],
): object | null {
  if (!text.length) return null;
  const three =
    text.length === 1 ? ["", text[0], ""] : [text[0], text[1], text[2] ?? ""];
  return {
    // Key order matters: the scale files the text under the id, and judges
    // it against `end`, as it reads them.
    id: 7000 + (userId % 1000),
    src: 2,
    start: 0,
    end: 0,
    rk: rank,
    images: [],
    cont: three.map((msg, i) => ({ msg, style: i + 1 })),
  };
}
