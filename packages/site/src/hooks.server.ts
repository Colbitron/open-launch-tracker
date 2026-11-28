import type { Handle } from "@sveltejs/kit/hooks";
import { direction, interfaceLanguage } from "#lib/i18n.js";

// Sets the document's language and direction from the interface language.
// The hook runs when pages are prerendered, so the static files carry both.
export const handle: Handle = ({ event, resolve }) => {
  const language = interfaceLanguage();
  return resolve(event, {
    transformPageChunk: ({ html }) =>
      html.replace("%lang%", language).replace("%dir%", direction(language)),
  });
};
