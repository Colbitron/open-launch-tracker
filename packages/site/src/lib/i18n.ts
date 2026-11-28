import { createInstance, type TFunction } from "i18next";
import { createContext } from "svelte";
import en from "#lib/messages/en.json";

// English is the only language for now. "Adding a language" in the README
// says what another one needs.
const resources = { en: { translation: en } };

/** A language the interface is available in. */
export type Language = keyof typeof resources;

/**
 * Decides the interface language of a page. Nothing else decides it: the
 * root layout's load function and the document's lang and dir both ask here.
 */
export function interfaceLanguage(): Language {
  return "en";
}

/** Looks up interface text by its key in the message files. */
export type Translator = TFunction;

const i18n = createInstance();
void i18n.init({
  fallbackLng: false,
  resources,
  // The messages are bundled, so initialization completes before init returns
  // and translators work during prerendering.
  initAsync: false,
  // Svelte escapes text it renders, so i18next must not escape it again.
  interpolation: { escapeValue: false },
});

/** The direction of a language's text, which sets the document's. */
export function direction(language: Language): "ltr" | "rtl" {
  return i18n.dir(language);
}

const [getContextTranslator, setContextTranslator] =
  createContext<Translator>();

/**
 * Gives every component below the root layout a translator for the page's
 * language. The language is read on each lookup, so text follows it when a
 * navigation changes it.
 */
export function provideTranslator(language: () => Language): void {
  const t = (...args: Parameters<Translator>) =>
    i18n.getFixedT(language())(...args);
  setContextTranslator(t as Translator);
}

/**
 * The translator for the page's language. Call it while a component
 * initializes.
 */
export function getTranslator(): Translator {
  return getContextTranslator();
}

/**
 * Text placed inside a message that may run in another direction than the
 * message, such as a name from a mission's data, a number with its unit or
 * a formatted time, isolated so that it keeps its own order: "776 km/h"
 * stays so in a right-to-left message. It is wrapped in the Unicode
 * isolates FSI and PDI, which do inside a string what `<bdi>` does around
 * an element. Use `<bdi>` where the text is an element's whole content.
 */
export function isolated(text: string): string {
  return `\u2068${text}\u2069`;
}

/**
 * Text from a published file with every Unicode control of direction taken
 * out: the embeddings and overrides and their pop (U+202A to U+202E), the
 * isolates and their pop (U+2066 to U+2069), and the left-to-right,
 * right-to-left and Arabic letter marks (U+200E, U+200F, U+061C). Use it
 * on such text before `isolated`, so that a pop in the text cannot end the
 * page's isolate early and an override cannot turn the text after it. The
 * text's own letters still run in their own direction.
 */
export function withoutDirectionControls(text: string): string {
  return text.replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu, "");
}

/** Names that a mission's data supplies and the message file may know. */
type NamedIn = "event" | "phase";

/**
 * The name for viewers of something a mission's data names: a canonical
 * event, or a phase. The message file names those it knows, under `event`
 * and `phase`; for any other, `otherwise` is returned, which is the
 * mission's own wording, so a viewer never sees a raw key.
 */
export function nameFromMessages(
  t: Translator,
  group: NamedIn,
  name: string,
  otherwise: string,
): string {
  // Only a plain name can be a key: words of lower-case letters and digits,
  // joined by single hyphens or spaces ("insertion burn"). Anything else,
  // such as a dot, could reach another part of the message file.
  if (!/^[a-z0-9]+([ -][a-z0-9]+)*$/.test(name)) return otherwise;
  // The key is made at run time, so the translator's types cannot check it.
  const lookUp = t as unknown as (
    key: string,
    options: { defaultValue: string },
  ) => unknown;
  const found = lookUp(`${group}.${name}`, { defaultValue: otherwise });
  return typeof found === "string" ? found : otherwise;
}
