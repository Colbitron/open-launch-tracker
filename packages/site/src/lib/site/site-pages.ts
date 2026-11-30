// The site's pages of text, in the order the footer's row gives them:
// About, FAQ, Credits, Privacy, Status; and the pages the header of a page
// with no globe names: Missions, About, FAQ and Status (HEADER_PAGES).
// A page is listed here once it exists, so no link leads to a page the
// site answers "not found" for, and the production sitemap never lists
// one.

/** A page: its address, and the message that names it in a list. */
export interface SitePage {
  /** Its address, from the site's root, without the slash it starts with and with the one it ends in. */
  readonly path:
    "missions/" | "about/" | "about/faq/" | "credits/" | "privacy/" | "status/";
  readonly name:
    | "site.pages.missions"
    | "site.pages.about"
    | "site.pages.faq"
    | "site.pages.credits"
    | "site.pages.privacy"
    | "site.pages.status";
}

/** The Missions page, which lists every mission (src/routes/missions/). */
export const MISSIONS_PAGE: SitePage = {
  path: "missions/",
  name: "site.pages.missions",
};

/** The text pages, which the footer's row links. */
export const SITE_PAGES: readonly SitePage[] = [
  { path: "about/", name: "site.pages.about" },
  { path: "about/faq/", name: "site.pages.faq" },
  { path: "credits/", name: "site.pages.credits" },
  { path: "privacy/", name: "site.pages.privacy" },
  { path: "status/", name: "site.pages.status" },
];

/**
 * The pages a page header names, beside the site's name: Missions, then
 * About, FAQ and Status. Credits and Privacy are in the footer's row alone.
 */
export const HEADER_PAGES: readonly SitePage[] = [
  MISSIONS_PAGE,
  ...SITE_PAGES.filter(
    (sitePage) =>
      sitePage.path === "about/" ||
      sitePage.path === "about/faq/" ||
      sitePage.path === "status/",
  ),
];
