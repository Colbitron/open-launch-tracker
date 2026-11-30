// The Missions page is written to build/missions/index.html, as the text
// pages are, so that its address ends in a slash and is a folder's index
// page, which every static host serves: /missions/. Its view is in the
// query, which the prerendered page never has (missions-view.ts).
export const trailingSlash = "always";
