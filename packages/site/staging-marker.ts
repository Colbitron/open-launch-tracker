import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { CESIUM_FOLDER } from "./cesium-assets.js";

// The build's `_headers` file, which Cloudflare's static assets read when the
// site is deployed and do not serve, and which site a build is for.
//
// Every build gets `_headers`, which tells browsers to keep the imagery's
// pictures for a year and never ask for them again: a set of imagery is
// never changed in place, since a new one goes in a new folder, as each
// folder's note says. See the README, "What the imagery is sent with". The
// same goes for the site's own code under _app/immutable/, whose names
// carry a hash of their contents, and for CesiumJS's own files, whose
// folder carries CesiumJS's version (cesium-assets.ts).
// It also gives every response the security headers in SECURITY_RULE.
//
// SITE_ENVIRONMENT, read from the environment of the build, is "staging"
// for the staging site, "production" for the production site, and unset for
// every other build. A staging build is marked not to be indexed: its
// `_headers` also puts `X-Robots-Tag: noindex` on every response, and it
// gets a robots.txt that disallows everything. A production build gets
// neither: it gets a robots.txt that allows everything and names its
// sitemap, and the sitemap, sitemap.xml, of the site's fixed pages. Any
// other build gets no robots.txt and no sitemap. See the README, "The
// staging site" and "The production site".
//
// A staging or production build is also held to its SITE_ORIGIN, which
// build:staging and build:production set and the site reads (src/env.ts):
// analytics start only on a page served from it. It must be the origin of
// the environment's one custom domain in wrangler.jsonc, or the build stops,
// so that the site never waits for an origin it is not served from.
//
// Run by Node as it is, this file checks instead that build/ is the build
// for a site, and fails if not: `node staging-marker.ts` that it is a
// staging build, `node staging-marker.ts production` that it is a
// production build. A staging build holds both its files as a staging build
// writes them, and no published area of its own. The staging site reads the
// published files from the data host Convex publishes to, production's since
// development went quiet (build:staging sets PUBLISHED_FILES_ADDRESS), and a
// staging build gets no copy of its own (published-files.ts), so a copy in
// build/ would be one nothing should read. A production build holds its
// three files as a production build writes them, every page its sitemap
// lists, no published area of its own, as production reads its own data
// host (build:production), and none of the staging marks: no
// `X-Robots-Tag`, no robots.txt that disallows, no `staging` in `_headers`
// or robots.txt, and in no file but the imagery's notes, in any case, the
// address of the staging site or of a staging data host, the retired one
// included (stagingAddresses); and it names production's data host, which
// it reads. Each build
// runs its check after building, and Wrangler runs each environment's build
// before it reads the assets to deploy (wrangler.jsonc), so no production
// build can be deployed to staging, and no staging build to production.

const VARIABLE = "SITE_ENVIRONMENT";

/** A year, in seconds. */
const ONE_YEAR_S = 365 * 24 * 60 * 60;

/** What the imagery's pictures are sent with: kept a year, never asked again. */
export const IMAGERY_CACHE_CONTROL = `public, max-age=${String(ONE_YEAR_S)}, immutable`;

/**
 * The rules of every build's `_headers`, which give the imagery's pictures
 * IMAGERY_CACHE_CONTROL. Only patterns Cloudflare documents are used: a
 * placeholder (`:name`) matches one part of a path, and a splat (`*`) at the
 * end matches the rest. The Earth sets' tiles are `<set>/<level>/<x>/<y>.jpg`;
 * the home page's pictures of Earth are `<set>/<size>/<name>.avif`, so the
 * same pattern holds them; the Moon's map is one file. The notes
 * (`README.md`) beside them match neither pattern, as a note may be edited
 * in place.
 * staging-marker.test.ts holds every file in static/imagery/ to this.
 */
const IMAGERY_RULES = [
  "# Every build: a set of imagery is never changed in place,",
  "# so its pictures are kept for a year. The notes beside them are not.",
  "/imagery/:set/:level/*",
  `  Cache-Control: ${IMAGERY_CACHE_CONTROL}`,
  "",
  "/imagery/moon-svs-4720/lroc-color-4k.jpg",
  `  Cache-Control: ${IMAGERY_CACHE_CONTROL}`,
  "",
].join("\n");

/**
 * The rules of every build's `_headers` that keep the code a year: the
 * site's own, whose files under _app/immutable/ SvelteKit names by a hash
 * of their contents, and CesiumJS's own files, in a folder named by its
 * version, which are copied from the installed package and so change only
 * with the version. Without them a second visit asked again for every file
 * a page needs, 75 for a globe page, and waited for each answer. Nothing
 * else under _app/ is named so (version.json is not), and is left out.
 */
const CODE_RULES = [
  "# Every build: files whose names change with their contents are kept a year.",
  "/_app/immutable/*",
  `  Cache-Control: ${IMAGERY_CACHE_CONTROL}`,
  "",
  `/${CESIUM_FOLDER}/*`,
  `  Cache-Control: ${IMAGERY_CACHE_CONTROL}`,
  "",
].join("\n");

/**
 * The rule of every build's `_headers` that gives every response its
 * security headers: no guessing of a file's type from its contents; the
 * site's origin alone, not the page, sent to another site a link leads to;
 * no framing by any page, in the old header and in the Content Security
 * Policy, which sets nothing else (CesiumJS's workers, blobs and WebGL would
 * need a full policy written and tested for them); no camera, microphone,
 * location, payment, USB or motion sensors, which the site never uses, while
 * the clipboard and the share sheet, which its link button uses, stay
 * allowed; and HTTPS alone for a year once a browser has reached the site
 * over it, for this host only, since not every host of the zone is known to
 * answer over HTTPS, and without asking browsers to preload it, which is
 * hard to undo.
 */
const SECURITY_RULE = [
  "# Every build: the security headers of every response.",
  "/*",
  "  X-Content-Type-Options: nosniff",
  "  Referrer-Policy: strict-origin-when-cross-origin",
  "  X-Frame-Options: DENY",
  "  Content-Security-Policy: frame-ancestors 'none'",
  "  Permissions-Policy: accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
  `  Strict-Transport-Security: max-age=${String(ONE_YEAR_S)}`,
  "",
].join("\n");

/** The rule a staging build adds to `_headers`. */
const NOT_TO_BE_INDEXED_RULE = [
  "# The staging site only (staging-marker.ts): no response is to be indexed.",
  "/*",
  "  X-Robots-Tag: noindex",
  "",
].join("\n");

/** The text of a build's `_headers`, the staging site's or any other. */
export function headersFile(staging: boolean): string {
  const rules = `${IMAGERY_RULES}\n${CODE_RULES}\n${SECURITY_RULE}`;
  return staging ? `${rules}\n${NOT_TO_BE_INDEXED_RULE}` : rules;
}

/** The files a staging build holds, which mark it, by their path in it. */
const STAGING_FILES: ReadonlyMap<string, string> = new Map([
  ["_headers", headersFile(true)],
  [
    "robots.txt",
    [
      "# The staging site only (staging-marker.ts): nothing is to be crawled.",
      "User-agent: *",
      "Disallow: /",
      "",
    ].join("\n"),
  ],
]);

/** The files any other build holds, by their path in it. */
const OTHER_FILES: ReadonlyMap<string, string> = new Map([
  ["_headers", headersFile(false)],
]);

/** The site's package folder, which holds this file. */
const siteFolder = fileURLToPath(new URL(".", import.meta.url));

/** The site's build, which Wrangler uploads (wrangler.jsonc, `assets`). */
const buildFolder = fileURLToPath(new URL("build/", import.meta.url));

/** The site's pages, one folder for each, as SvelteKit reads them. */
const routesFolder = fileURLToPath(new URL("src/routes/", import.meta.url));

/**
 * The site's Cloudflare configuration, `wrangler.jsonc`, as far as this file
 * reads it: each environment's custom domains.
 */
interface WranglerConfig {
  readonly env?: Readonly<
    Record<
      string,
      {
        readonly routes?: readonly {
          readonly pattern: string;
          readonly custom_domain?: boolean;
        }[];
      }
    >
  >;
}

/**
 * `wrangler.jsonc`, read as JSON once its comment lines and trailing commas
 * are taken out. The file keeps every comment on a line of its own, so a
 * comment after a value fails the parse here, by name, rather than being
 * read as part of the value.
 */
function readWranglerConfig(): WranglerConfig {
  const file = path.join(siteFolder, "wrangler.jsonc");
  const json = readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .join("\n")
    .replace(/,(\s*[}\]])/g, "$1");
  try {
    return JSON.parse(json) as WranglerConfig;
  } catch (error) {
    throw new Error(
      `staging-marker: ${file} could not be read once its comment lines and trailing commas were taken out. Keep each comment on a line of its own.`,
      { cause: error },
    );
  }
}

/**
 * The address a Wrangler environment is served at, such as
 * `www.openlaunchtracker.org`: its one custom domain in `wrangler.jsonc`.
 * The build script's SITE_ORIGIN repeats it, and the build checks the two
 * agree.
 */
function servedAt(environment: string): string {
  const domains = (readWranglerConfig().env?.[environment]?.routes ?? [])
    .filter((route) => route.custom_domain === true)
    .map((route) => route.pattern);
  const [domain] = domains;
  if (domains.length !== 1 || domain === undefined) {
    throw new Error(
      `staging-marker: the "${environment}" environment in wrangler.jsonc has ${String(domains.length)} custom domains; this file reads the site's address from its one custom domain.`,
    );
  }
  return domain;
}

/**
 * A site's data host's address, such as
 * `https://data.openlaunchtracker.org/`: the PUBLISHED_FILES_ADDRESS
 * that its build script, such as build:staging, sets in `package.json`, the
 * one place it is written.
 */
function dataAddress(script: "build:staging" | "build:production"): string {
  const file = path.join(siteFolder, "package.json");
  const { scripts } = JSON.parse(readFileSync(file, "utf8")) as {
    scripts?: Record<string, string>;
  };
  const address = /\bPUBLISHED_FILES_ADDRESS=(\S+)/.exec(
    scripts?.[script] ?? "",
  )?.[1];
  if (address === undefined) {
    throw new Error(
      `staging-marker: ${script} in ${file} sets no PUBLISHED_FILES_ADDRESS, so its data host is not known.`,
    );
  }
  return new URL(address).href;
}

/** A site's data host, such as `data.openlaunchtracker.org`. */
function dataHost(script: "build:staging" | "build:production"): string {
  return new URL(dataAddress(script)).host;
}

/**
 * The staging data host development published to until it went quiet on
 * 2026-11-26. It no longer changes, so a build that read it would show
 * missions that had stopped, which is worse than reading staging; and since
 * build:staging no longer names it, it is written here.
 */
const RETIRED_STAGING_DATA_HOST = "staging-data.openlaunchtracker.org";

/**
 * The staging addresses no production build may name: the staging site's,
 * the retired staging data host, and build:staging's data host while that is
 * not production's own. Since development went quiet, on 2026-11-26, the
 * staging site reads production's published files (README, "What the
 * staging site reads"), so build:staging names production's data host,
 * which the production build names as its own.
 */
function stagingAddresses(): string[] {
  const production = dataHost("build:production");
  const staging = dataHost("build:staging");
  return [
    ...new Set([
      servedAt("staging"),
      RETIRED_STAGING_DATA_HOST,
      ...(staging === production ? [] : [staging]),
    ]),
  ];
}

/**
 * Whether a file of the build, by its path in it, is one of the imagery's
 * notes, `imagery/<set>/README.md` or deeper, which say where each set is
 * kept, the staging data host among them, and which the site never reads.
 */
const isImageryNote = (file: string): boolean =>
  /^imagery\/(?:[^/]+\/)+README\.md$/.test(file);

/**
 * Pages that are not fixed, so not in the sitemap, by their address, each
 * with the reason.
 */
const NOT_FIXED_PAGES: ReadonlyMap<string, string> = new Map([
  [
    "/mission/",
    "the mission page, one page for every mission, which takes the mission from its address and without one names none",
  ],
]);

/**
 * The site's fixed pages, by their address, such as `/` and `/about/`: each
 * folder of src/routes/ that holds a page, by the address SvelteKit gives it
 * (a group's folder, such as `(info)`, is no part of it, and every page's
 * address ends in a slash, `trailingSlash` being "always"), but for pages
 * with a parameter in their address and NOT_FIXED_PAGES. Every page is
 * prerendered, so each is in the build; the production build's check holds
 * the build to it all the same.
 */
export function fixedPages(): string[] {
  const pages = new Set<string>();
  for (const entry of readdirSync(routesFolder, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || !/^\+page\.(svelte|ts|js)$/.test(entry.name))
      continue;
    const parts = path
      .relative(routesFolder, entry.parentPath)
      .split(path.sep)
      .filter((part) => part !== "" && !/^\(.*\)$/.test(part));
    if (parts.some((part) => part.includes("["))) continue;
    const page = parts.length === 0 ? "/" : `/${parts.join("/")}/`;
    if (!NOT_FIXED_PAGES.has(page)) pages.add(page);
  }
  return [...pages].sort();
}

/** The production site's origin, such as `https://www.openlaunchtracker.org`. */
function productionOrigin(): string {
  return `https://${servedAt("production")}`;
}

/** The files a production build holds, by their path in it. */
function productionFiles(): ReadonlyMap<string, string> {
  const origin = productionOrigin();
  return new Map([
    ["_headers", headersFile(false)],
    [
      "robots.txt",
      [
        "# The production site: everything may be crawled.",
        "User-agent: *",
        "Allow: /",
        "",
        `Sitemap: ${origin}/sitemap.xml`,
        "",
      ].join("\n"),
    ],
    [
      "sitemap.xml",
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...fixedPages().map(
          (page) => `  <url><loc>${origin}${page}</loc></url>`,
        ),
        "</urlset>",
        "",
      ].join("\n"),
    ],
  ]);
}

/** Which site a build is for. */
type SiteEnvironment = "staging" | "production" | undefined;

/**
 * Which site this build is for: staging's, production's or neither. Unset or
 * empty, neither; any value but "staging" or "production" stops the build,
 * naming the variable, so that a misspelled marker never builds a staging
 * site that can be indexed.
 */
function siteEnvironment(): SiteEnvironment {
  const value = process.env[VARIABLE];
  if (value === undefined || value === "") return undefined;
  if (value === "staging" || value === "production") return value;
  throw new Error(
    `staging-marker: ${VARIABLE} must be "staging" for the staging site, "production" for the production site, or unset for any other build, got "${value}".`,
  );
}

/**
 * Stops a staging or production build whose SITE_ORIGIN, read from the
 * environment of the build as build:staging and build:production set it, is
 * not the origin of the environment's custom domain in wrangler.jsonc.
 */
function checkSiteOrigin(environment: SiteEnvironment): void {
  if (environment === undefined) return;
  const expected = `https://${servedAt(environment)}`;
  const found = (process.env.SITE_ORIGIN ?? "").trim().replace(/\/$/, "");
  if (found !== expected) {
    throw new Error(
      `staging-marker: a ${environment} build's SITE_ORIGIN must be ${expected}, the "${environment}" environment's custom domain in wrangler.jsonc, as build:${environment} sets it, got "${found}". A copy served at another address also needs its own POSTHOG_KEY, or none, in build:${environment}: the key there is the project's.`,
    );
  }
}

/** The files a build holds, by their path in it, for the site it is for. */
function filesFor(environment: SiteEnvironment): ReadonlyMap<string, string> {
  if (environment === "staging") return STAGING_FILES;
  if (environment === "production") return productionFiles();
  return OTHER_FILES;
}

/**
 * Gives every build its `_headers`, marks a staging build not to be indexed,
 * and gives a production build its robots.txt and sitemap.
 */
export function stagingMarker(): Plugin {
  return {
    name: "staging-marker",
    // Builds only: a stray SITE_ENVIRONMENT never reaches the dev server or
    // Vitest.
    apply: "build",

    // Before anything is built, so that a bad value, or a production
    // address that cannot be read, stops the build at once.
    buildStart() {
      const environment = siteEnvironment();
      checkSiteOrigin(environment);
      filesFor(environment);
    },

    // As published-files.ts does, into the browser part's output, which
    // becomes the site's static files.
    writeBundle() {
      if (this.environment.name !== "client") return;
      const environment = siteEnvironment();
      const files = filesFor(environment);
      const { root, build, logger } = this.environment.config;
      for (const [name, text] of files) {
        try {
          // "wx": never replace a file of the same name already in the
          // build, such as a robots.txt put in static/ one day.
          writeFileSync(path.resolve(root, build.outDir, name), text, {
            flag: "wx",
          });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          throw new Error(
            `staging-marker: the build already holds ${name}, and the build writes its own ${name} and never replaces one. Remove ${name} from what the build copies (static/, or another plugin), or give what it holds a place in this plugin.`,
            { cause: error },
          );
        }
      }
      logger.info(
        environment === "staging"
          ? `staging-marker: a staging build, marked not to be indexed, with the imagery's cache lifetime and the security headers: ${[...files.keys()].join(", ")}.`
          : environment === "production"
            ? `staging-marker: a production build, for ${productionOrigin()}, to be indexed, with the imagery's cache lifetime and the security headers: ${[...files.keys()].join(", ")}; its sitemap lists ${fixedPages().join(", ")}.`
            : "staging-marker: _headers, with the imagery's cache lifetime and the security headers.",
      );
    },
  };
}

/**
 * The reasons `folder` is not marked as a staging build: each of the
 * staging files missing, or not as a staging build writes it. None if it is.
 */
function unmarked(folder: string): string[] {
  const problems: string[] = [];
  for (const [name, text] of STAGING_FILES) {
    let found: string;
    try {
      found = readFileSync(path.join(folder, name), "utf8");
    } catch {
      problems.push(`${name} is missing`);
      continue;
    }
    if (found !== text) problems.push(`${name} is not the staging build's`);
  }
  return problems;
}

/** The build's own published area, which a staging build never has. */
const OWN_PUBLISHED_AREA = "published";

/** Checks that build/ is a staging build, and exits with 1 if not. */
function checkStagingBuild(): void {
  const problems = unmarked(buildFolder);
  if (problems.length > 0) {
    console.error(
      `staging-marker: ${buildFolder} is not marked not to be indexed (${problems.join("; ")}), so it is not deployed to staging. Make it with SITE_ENVIRONMENT=staging, as build:staging does.`,
    );
    process.exit(1);
  }
  if (existsSync(path.join(buildFolder, OWN_PUBLISHED_AREA))) {
    console.error(
      `staging-marker: ${buildFolder} holds a published area of its own, ${OWN_PUBLISHED_AREA}/, so it is not deployed to staging, where the site reads the published files from the data host. Make it with build:staging, which sets PUBLISHED_FILES_ADDRESS to the data host.`,
    );
    process.exit(1);
  }
  console.log(
    `staging-marker: ${buildFolder} is marked not to be indexed (${[...STAGING_FILES.keys()].join(", ")}) and holds no published area of its own.`,
  );
}

/** Every file in `folder`, by its path from it, hidden files included. */
function everyFile(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(folder, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/"),
    );
}

/**
 * The reasons `folder` is not a production build: each staging mark it
 * carries, each of the production files missing or not as a production
 * build writes it, each page of the sitemap the build lacks, a published
 * area of its own, and no file naming the production data host. None if it
 * is one.
 */
function notProduction(folder: string): string[] {
  const problems: string[] = [];
  const read = (name: string): string | undefined => {
    try {
      return readFileSync(path.join(folder, name), "utf8");
    } catch {
      return undefined;
    }
  };

  // The staging marks, each by name, before the exact comparison below,
  // which would catch each of them too but say less.
  const headers = read("_headers") ?? "";
  const robots = read("robots.txt") ?? "";
  if (/x-robots-tag/i.test(headers))
    problems.push("_headers sets X-Robots-Tag, the staging mark");
  if (/^\s*disallow:\s*\S/im.test(robots))
    problems.push("robots.txt disallows crawling, the staging mark");
  for (const [name, text] of [
    ["_headers", headers],
    ["robots.txt", robots],
  ] as const)
    if (/staging/i.test(text))
      problems.push(`${name} names staging, as only the staging marks do`);
  // Every file but the imagery's notes, the site's own code among them,
  // read without regard to case, as a host name is. The production data
  // host's address must be in one of them, as the build that reads it holds
  // it in its code; a build that reads `/published/` or any other host does
  // not.
  const stagingHosts = stagingAddresses();
  const productionAddress = dataAddress("build:production").toLowerCase();
  let readsProductionHost = false;
  for (const file of everyFile(folder).filter((name) => !isImageryNote(name))) {
    const text = readFileSync(path.join(folder, file))
      .toString("latin1")
      .toLowerCase();
    for (const host of stagingHosts)
      if (text.includes(host.toLowerCase()))
        problems.push(`${file} names ${host}, a staging address`);
    if (text.includes(productionAddress)) readsProductionHost = true;
  }
  if (!readsProductionHost)
    problems.push(
      `no file names ${productionAddress}, the production data host build:production sets, so the build does not read it`,
    );

  for (const [name, text] of productionFiles()) {
    const found = read(name);
    if (found === undefined) problems.push(`${name} is missing`);
    else if (found !== text)
      problems.push(`${name} is not the production build's`);
  }
  for (const page of fixedPages())
    if (!existsSync(path.join(folder, page, "index.html")))
      problems.push(`the sitemap lists ${page}, which the build lacks`);
  if (existsSync(path.join(folder, OWN_PUBLISHED_AREA)))
    problems.push(
      `it holds a published area of its own, ${OWN_PUBLISHED_AREA}/, where production reads the published files from its data host`,
    );
  return problems;
}

/** Checks that build/ is a production build, and exits with 1 if not. */
function checkProductionBuild(): void {
  const problems = notProduction(buildFolder);
  if (problems.length > 0) {
    console.error(
      `staging-marker: ${buildFolder} is not a production build (${problems.join("; ")}), so it is not deployed to production. Make it with build:production.`,
    );
    process.exit(1);
  }
  console.log(
    `staging-marker: ${buildFolder} is a production build for ${productionOrigin()} (${[...productionFiles().keys()].join(", ")}), reading ${dataAddress("build:production")}, with every page its sitemap lists, no staging mark and no published area of its own.`,
  );
}

if (import.meta.main) {
  const [site, ...rest] = process.argv.slice(2);
  if (rest.length === 0 && site === undefined) checkStagingBuild();
  else if (rest.length === 0 && site === "production") checkProductionBuild();
  else {
    console.error(
      `staging-marker: run as \`node staging-marker.ts\` to check a staging build, or \`node staging-marker.ts production\` to check a production build; got ${JSON.stringify(process.argv.slice(2))}.`,
    );
    process.exit(1);
  }
}
