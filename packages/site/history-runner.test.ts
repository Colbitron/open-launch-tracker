// The history runner over invented inputs: mission details, a
// mission list and a match to Launch Library 2, all made up here, with
// links, ids, times and T-zeros of no real mission. The details' timelines
// are worded as the repository's event-name mapping records. Nothing is
// read from outside the repository but the temporary folder.

import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readMissionOverlay } from "@open-launch-tracker/flight-model";
import { afterEach, expect, test } from "vitest";
import type { HistoryRunOptions } from "./history-runner.js";
import { HistoryRunError, runHistory } from "./history-runner.js";

const entry = (id: number, time: string, description: string) => ({
  id,
  time,
  description,
});

/** An invented Falcon 9 mission whose booster lands on a droneship. */
const postLaunch = [
  entry(
    3,
    "00:01:10",
    "Max Q (moment of peak mechanical stress on the rocket)",
  ),
  entry(4, "00:02:30", "1st stage main engine cutoff (MECO)"),
  entry(5, "00:02:34", "1st and 2nd stages separate"),
  entry(6, "00:02:40", "2nd stage engine starts (SES-1)"),
  entry(7, "00:03:00", "Fairing separation"),
  entry(8, "00:08:30", "1st stage landing"),
  entry(9, "00:08:40", "2nd stage engine cutoff (SECO-1)"),
  entry(10, "00:59:00", "Starlink satellites deploy"),
];

function detail(missionId: string, post: readonly object[]) {
  return {
    missionId,
    preLaunchTimeline: {
      timelineEntries: [entry(2, "00:00:00", "Falcon 9 liftoff")],
    },
    postLaunchTimeline: { timelineEntries: post },
  };
}

const listEntry = (link: string, title: string) => ({
  link,
  title,
  vehicle: "Falcon 9",
  launchSite: "SLC-40, Florida",
  returnSite: "Droneship",
  missionStatus: "final",
});

const temporary: string[] = [];

afterEach(() => {
  for (const folder of temporary.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** The invented inputs, in a new temporary folder, and an output folder there. */
function inventedInputs(): HistoryRunOptions {
  const folder = mkdtempSync(path.join(tmpdir(), "history-runner-test-"));
  temporary.push(folder);
  const details = path.join(folder, "details");
  mkdirSync(details);
  const write = (file: string, json: unknown) => {
    writeFileSync(file, JSON.stringify(json));
  };
  write(path.join(details, "1.json"), detail("invented-one", postLaunch));
  // The stage separation listed after the engine start that follows it.
  const separation = ({ id }: { id: number }) => id === 5;
  const outOfOrder = [
    ...postLaunch.filter((one) => one.id < 7 && !separation(one)),
    ...postLaunch.filter(separation),
    ...postLaunch.filter(({ id }) => id >= 7),
  ];
  write(path.join(details, "2.json"), detail("invented-two", outOfOrder));
  write(path.join(details, "3.json"), detail("invented-three", postLaunch));
  const missionList = path.join(folder, "list.json");
  write(missionList, [
    listEntry("invented-one", "Invented One Mission"),
    listEntry("invented-two", "Invented Two Mission"),
    listEntry("invented-three", "Invented Three Mission"),
    listEntry("invented-no-detail", "Invented Mission With No Detail"),
  ]);
  // No match for invented-three, so it has no T-zero.
  const matches = path.join(folder, "matched.csv");
  writeFileSync(
    matches,
    [
      "spacex_link,ll2_launch_name,ll2_launch_id,net_utc_as_received",
      'invented-one,"Falcon 9 | Invented, One",invented-launch-1,2030-01-02T03:04:05Z',
      "invented-two,Falcon 9 | Invented Two,invented-launch-2,2030-02-03T04:05:06Z",
      "",
    ].join("\n"),
  );
  return {
    missionList,
    details,
    matches,
    output: path.join(folder, "output"),
    publishedAtMs: Date.parse("2030-06-01T00:00:00Z"),
  };
}

test("publishes a mission whose timeline reads, and refuses one out of order and one with no T-zero, each with its code", () => {
  const options = inventedInputs();
  const report = runHistory(options);

  expect(report.counts).toMatchObject({
    missions: 3,
    published: 1,
    refused: 2,
    refusedAt: { assembleMissionRecord: 1, generateEvents: 1 },
  });
  expect(report.missions.map(({ link }) => link)).toEqual([
    "invented-one",
    "invented-three",
    "invented-two",
  ]);
  const [one, three, two] = report.missions;
  expect(one).toMatchObject({
    outcome: "published",
    record: "missions/invented-one.json",
  });
  expect(two).toMatchObject({
    outcome: "refused",
    refusedAt: "generateEvents",
  });
  expect(two?.reports.map(({ code }) => code)).toContain("times-out-of-order");
  expect(three?.reports.map(({ code }) => code)).toEqual([
    "no-t-zero",
    "no-launch-library-2-match",
  ]);

  // T-zero is Launch Library 2's net as given, with its seconds, stated to the minute.
  expect(readdirSync(path.join(options.output, "missions"))).toEqual([
    "invented-one.json",
  ]);
  const record = JSON.parse(
    readFileSync(
      path.join(options.output, "missions", "invented-one.json"),
      "utf8",
    ),
  ) as { tZero: unknown };
  expect(record.tZero).toMatchObject({
    utc: "2030-01-02T03:04:05Z",
    precision: "minute",
    source: "https://ll.thespacedevs.com/2.3.0/launches/invented-launch-1/",
    sourceField: "net",
  });
});

test("running twice on the same inputs writes the same bytes, into a new folder or over its own", () => {
  const options = inventedInputs();
  const files = (folder: string) =>
    ["report.json", "missions/invented-one.json"].map((file) =>
      readFileSync(path.join(folder, file), "utf8"),
    );
  runHistory(options);
  const first = files(options.output);
  runHistory({ ...options, publishedAtMs: Date.parse("2031-01-01T00:00:00Z") });
  expect(files(options.output)).toEqual(first);
  const other = `${options.output}-again`;
  runHistory({ ...options, output: other });
  expect(files(other)).toEqual(first);
});

// A temporary folder stands in for the repository's root, so that a broken
// guard writes into it rather than into the repository.
test.each([
  ["a folder inside it", "generated"],
  ["a folder inside it whose name starts with two dots", "..hidden"],
])(
  "refuses an output folder inside the repository, %s, and writes nothing",
  (_, inside) => {
    const options = inventedInputs();
    const root = path.join(path.dirname(options.output), "repository");
    mkdirSync(root);
    const output = path.join(root, inside, "output");
    expect(() =>
      runHistory({ ...options, output, repositoryRoot: root }),
    ).toThrow(HistoryRunError);
    expect(readdirSync(root)).toEqual([]);
  },
);

// Each row changes a folder the runner wrote before; the runner must refuse
// it and delete nothing.
test.each([
  [
    "whose missions/ is a link to another folder",
    (output: string, other: string) => {
      rmSync(path.join(output, "missions"), { recursive: true });
      symlinkSync(other, path.join(output, "missions"));
    },
  ],
  [
    "whose missions/ holds a file the runner did not write",
    (output: string) => {
      writeFileSync(path.join(output, "missions", "mine.json"), "{}");
    },
  ],
])(
  "refuses an output folder the runner wrote before %s, and deletes nothing",
  (_, change) => {
    const options = inventedInputs();
    runHistory(options);
    const other = `${options.output}-other`;
    mkdirSync(other);
    // Named as a record the earlier report lists, so that only the link's
    // guard keeps it.
    writeFileSync(path.join(other, "invented-one.json"), "{}");
    change(options.output, other);
    const before = [options.output, other].map((folder) =>
      readdirSync(folder, { recursive: true }).sort(),
    );
    expect(() => runHistory(options)).toThrow(HistoryRunError);
    expect(
      [options.output, other].map((folder) =>
        readdirSync(folder, { recursive: true }).sort(),
      ),
    ).toEqual(before);
  },
);

// Overlays, in a folder of their own beside the invented inputs: a mission's
// hand facts, laid over its generated record (data/README.md, "Overlays").
const nameItem = (replaces: string) => ({
  kind: "mission-name",
  title: "Invented One, named by hand",
  replaces,
  source: "https://example.com/invented",
});

function withOverlays(files: Readonly<Record<string, unknown>>) {
  const options = inventedInputs();
  const overlays = path.join(path.dirname(options.output), "overlays");
  mkdirSync(overlays);
  for (const [file, json] of Object.entries(files)) {
    writeFileSync(path.join(overlays, file), JSON.stringify(json));
  }
  return { ...options, overlays };
}

test("lays an overlay over its mission's record, holds a mission whose overlay no longer fits and writes no record for it, and reads a missing folder as none", () => {
  const applied = withOverlays({
    "invented-one.json": {
      missionId: "invented-one",
      items: [nameItem("Invented One Mission")],
    },
  });
  expect(runHistory(applied).missions[0]).toMatchObject({
    outcome: "published",
    overlay: "invented-one.json",
    name: "Invented One, named by hand",
  });
  const record = JSON.parse(
    readFileSync(
      path.join(applied.output, "missions", "invented-one.json"),
      "utf8",
    ),
  ) as { generated: unknown };
  expect(record.generated).toMatchObject({
    fromHistory: true,
    handFacts: [{ kind: "mission-name", at: "mission.title" }],
  });

  // invented-three, which has no T-zero, is held by the assembly, after
  // generateEvents was given its overlay, so the report names it.
  const orphaned = withOverlays({
    "invented-one.json": {
      missionId: "invented-one",
      items: [nameItem("A name the generator does not give")],
    },
    "invented-three.json": {
      missionId: "invented-three",
      items: [nameItem("Invented Three Mission")],
    },
  });
  const [held, heldBefore] = runHistory(orphaned).missions;
  expect(held).toMatchObject({
    outcome: "refused",
    refusedAt: "applyOverlay",
    overlay: "invented-one.json",
    record: null,
  });
  expect(heldBefore).toMatchObject({
    link: "invented-three",
    refusedAt: "assembleMissionRecord",
    overlay: "invented-three.json",
  });
  expect(held?.reports.map(({ code }) => code)).toContain("overlay-orphaned");
  expect(readdirSync(path.join(orphaned.output, "missions"))).toEqual([]);

  const none = withOverlays({});
  expect(
    runHistory({ ...none, overlays: path.join(none.overlays, "absent") }).inputs
      .overlays,
  ).toEqual({ files: {}, withoutADetail: [] });
});

test.each([
  [
    "a file not named after its mission",
    {
      "misnamed.json": {
        missionId: "invented-one",
        items: [nameItem("Invented One Mission")],
      },
    },
    /the overlay misnamed\.json is for "invented-one", so its file must be named invented-one\.json/,
  ],
  [
    "an overlay that cannot be read",
    {
      "invented-one.json": {
        missionId: "invented-one",
        items: [{ ...nameItem("Invented One Mission"), source: "nowhere" }],
      },
    },
    /the overlay invented-one\.json cannot be read: missionOverlay\.items\[0\]\.source: must be a URL/,
  ],
])("stops the run, writing nothing, for %s", (_, files, message) => {
  const options = withOverlays(files);
  expect(() => runHistory(options)).toThrow(message);
  expect(readdirSync(path.dirname(options.output))).not.toContain("output");
});

// The overlays committed in data/overlays/, which nothing else reads
// outside a run: each must read, and be named after its mission, as the
// runner requires before it generates anything.
test("every overlay in data/overlays/ reads without a refusal, in a file named after its mission", () => {
  const folder = fileURLToPath(
    new URL("../../data/overlays/", import.meta.url),
  );
  const files = readdirSync(folder).filter((name) => name.endsWith(".json"));
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const json: unknown = JSON.parse(
      readFileSync(path.join(folder, file), "utf8"),
    );
    expect(`${readMissionOverlay(json).missionId}.json`).toBe(file);
  }
});

// Rule 3 of "Launch direction and target orbit" over past missions: each
// published Falcon 9 drawn as far as staging, on an estimated heading,
// unless its overlay gives a plan; any other rocket, and a Falcon 9 the
// rule cannot draw, published with its events alone, as before.
test("draws a past Falcon 9 as far as staging, leaves a Falcon Heavy and a hand planned end alone, and publishes one with no heading with its events alone", () => {
  const options = withOverlays({
    "invented-four.json": {
      missionId: "invented-four",
      items: [
        {
          kind: "launch-direction",
          launchDirection: {
            direction: "northeast",
            azimuthInertialDeg: 45,
            azimuthGroundRelativeDeg: 45,
            source: "https://example.com/invented",
          },
          replaces: null,
          source: "https://example.com/invented",
        },
        {
          kind: "planned-end-point",
          vehicleId: "booster",
          plannedEndPoint: {
            kind: "fixed-site",
            siteId: "lz-40",
            event: "landing",
          },
          replaces: null,
          source: "https://example.com/invented",
        },
      ],
    },
  });
  const folder = path.dirname(options.output);
  const heavy = [
    entry(2, "00:00:00", "Falcon Heavy liftoff"),
    ...postLaunch.slice(0, 1),
    entry(11, "00:02:00", "Side boosters separate"),
    ...postLaunch.slice(1),
  ];
  writeFileSync(
    path.join(options.details, "4.json"),
    JSON.stringify(detail("invented-four", postLaunch)),
  );
  writeFileSync(
    path.join(options.details, "5.json"),
    JSON.stringify({
      missionId: "invented-heavy",
      preLaunchTimeline: null,
      postLaunchTimeline: { timelineEntries: heavy },
    }),
  );
  writeFileSync(
    path.join(options.details, "6.json"),
    JSON.stringify(detail("invented-starbase", postLaunch)),
  );
  const list = JSON.parse(
    readFileSync(options.missionList, "utf8"),
  ) as object[];
  writeFileSync(
    options.missionList,
    JSON.stringify([
      ...list,
      listEntry("invented-four", "Invented Four Mission"),
      {
        ...listEntry("invented-heavy", "Invented Heavy Mission"),
        vehicle: "Falcon Heavy",
        launchSite: "LC-39A, Florida",
      },
      {
        ...listEntry("invented-starbase", "Invented Starbase Mission"),
        launchSite: "Pad 1, Starbase",
      },
    ]),
  );
  writeFileSync(
    options.matches,
    `${readFileSync(options.matches, "utf8")}${[
      "invented-four,x,invented-launch-4,2030-03-04T05:06:07Z",
      "invented-heavy,x,invented-launch-5,2030-04-05T06:07:08Z",
      "invented-starbase,x,invented-launch-6,2030-05-06T07:08:09Z",
      "",
    ].join("\n")}`,
  );
  const report = runHistory(options);
  const byLink = new Map(report.missions.map((one) => [one.link, one]));
  const codes = (link: string) =>
    byLink.get(link)?.reports.map(({ code }) => code) ?? [];
  const record = (link: string) =>
    JSON.parse(
      readFileSync(
        path.join(folder, "output", "missions", `${link}.json`),
        "utf8",
      ),
    ) as {
      launchDirection?: { source: string };
      vehicles: { id: string; plannedEndPoint?: { kind: string } }[];
    };
  const ends = (link: string) =>
    Object.fromEntries(
      record(link).vehicles.map(({ id, plannedEndPoint }) => [
        id,
        plannedEndPoint?.kind,
      ]),
    );

  // Drawn: the booster and the second stage end at stage separation, on a
  // heading estimated within SLC-40's usual half of the compass.
  expect(byLink.get("invented-one")?.outcome).toBe("published");
  expect(codes("invented-one")).toContain("ascent-drawn-to-staging");
  expect(ends("invented-one")).toMatchObject({
    booster: "drawn-to-separation",
    "upper-stage": "drawn-to-separation",
  });
  expect(record("invented-one").launchDirection?.source).toBe("estimate");

  // Left alone: the rocket the rule is not written for, and the hand plan.
  expect(byLink.get("invented-heavy")?.outcome).toBe("published");
  expect(
    codes("invented-heavy").filter((code) => code.startsWith("ascent")),
  ).toEqual([]);
  expect(Object.values(ends("invented-heavy"))).not.toContain(
    "drawn-to-separation",
  );
  // The hand plan is the overlay's alone, whatever then becomes of it: this
  // invented one is no plan the publisher can fly, so it is held there, as
  // it was before the rule.
  expect(codes("invented-four")).toContain("ascent-not-drawn-plan-given");
  expect(codes("invented-four")).not.toContain("ascent-drawn-to-staging");

  // No usual direction for the pad: published with its events alone.
  expect(byLink.get("invented-starbase")?.outcome).toBe("published");
  expect(codes("invented-starbase")).toContain("ascent-not-drawn-no-heading");
  expect(record("invented-starbase").launchDirection).toBeUndefined();
  expect(Object.values(ends("invented-starbase"))).toEqual(
    record("invented-starbase").vehicles.map(() => undefined),
  );
});
