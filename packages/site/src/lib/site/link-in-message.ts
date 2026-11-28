// A message with links inside it, such as "The source code is on GitHub:
// {{link}}.", whose words around the links are the message's and whose
// links' words are other messages or addresses. The message is looked up
// with a stand-in for each link, and split around them, so that a
// translation may put each link anywhere in its sentence. A message has at
// most two, {{link}} and {{secondLink}}, and may also have {{lead}}: words
// it opens with in bold, from a message of their own, as in "Kept for this
// tab only, in session storage: …".

/**
 * What stands in for each link while the message is looked up: private-use
 * characters no message holds. Pass the whole object to the translator.
 */
export const LINK_STAND_INS = {
  link: "\uE000",
  secondLink: "\uE001",
  lead: "\uE002",
} as const;

/** A stand-in's name in a message: `{{link}}`, `{{secondLink}}` or `{{lead}}`. */
export type LinkName = keyof typeof LINK_STAND_INS;

/** A run of a message's own words, or the place of one of its links. */
export type MessagePart = { text: string } | { link: LinkName };

/**
 * A message looked up with LINK_STAND_INS, as its words and its links in
 * order. Each of `links` must be in it exactly once, and no other.
 */
export function linkParts(
  message: string,
  links: readonly LinkName[],
): MessagePart[] {
  const parts: MessagePart[] = [];
  const found: LinkName[] = [];
  let text = "";
  for (const character of message) {
    const link = (Object.keys(LINK_STAND_INS) as LinkName[]).find(
      (name) => LINK_STAND_INS[name] === character,
    );
    if (link === undefined) {
      text += character;
      continue;
    }
    if (text !== "") parts.push({ text });
    text = "";
    parts.push({ link });
    found.push(link);
  }
  if (text !== "") parts.push({ text });
  const expected = [...links].sort().join();
  if ([...found].sort().join() !== expected) {
    throw new Error(
      `The message must hold each of ${links.map((name) => `{{${name}}}`).join(" and ")} exactly once, and no other link: "${message}".`,
    );
  }
  return parts;
}
