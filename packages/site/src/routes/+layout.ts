import { interfaceLanguage } from "#lib/i18n.js";
import type { LayoutLoad } from "./$types";

// Every page is prerendered to a static file; see vite.config.ts.
export const prerender = true;

export const load: LayoutLoad = () => ({ language: interfaceLanguage() });
