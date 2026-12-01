// Finding a mission by name, as the Missions page's name field does
// (missions-table.ts): every word typed must be in the name, compared with
// accents and other marks taken off, curly apostrophes made straight and
// case ignored.

/**
 * The words of what was typed, each folded as a name is: "Crew 12" gives
 * "crew" and "12", which "Crew-12 Mission" holds both of.
 */
export function findTerms(text: string): string[] {
  return foldedForFinding(text).split(/\s+/u).filter(Boolean);
}

/**
 * Text as it is compared when finding a mission by name: with accents
 * and other marks taken off, each curly apostrophe made straight (the
 * names have both "SDA’s" and "SDA's"), and in lower case.
 */
export function foldedForFinding(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[‘’ʼ]/gu, "'")
    .toLowerCase();
}
