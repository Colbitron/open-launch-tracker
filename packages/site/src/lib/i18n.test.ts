import { BUILDER_PHASE_NAMES } from "@open-launch-tracker/flight-model";
import { createInstance } from "i18next";
import { expect, test } from "vitest";
import { nameFromMessages, type Translator } from "#lib/i18n.js";
import en from "#lib/messages/en.json";

test("every phase name the builder can give has a message", () => {
  const i18n = createInstance();
  void i18n.init({
    lng: "en",
    resources: { en: { translation: en } },
    initAsync: false,
  });
  const t: Translator = i18n.getFixedT("en");
  const missing = BUILDER_PHASE_NAMES.filter(
    (name) => nameFromMessages(t, "phase", name, "") === "",
  );
  expect(missing).toEqual([]);
});
