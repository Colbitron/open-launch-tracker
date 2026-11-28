// Gives t() the keys of the English messages, so a key that does not exist
// is a type error.
import type en from "#lib/messages/en.json";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: { translation: typeof en };
  }
}
