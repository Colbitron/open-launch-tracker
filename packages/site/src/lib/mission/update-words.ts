// What the update notice says (UpdateNotice.svelte), in words from the
// message file: its state, and for an update ready or shown, what it
// changes, by the first rule that applies (docs/spec/site.md, "Mission
// updates").
import type { Formatters, UnitSystem } from "#lib/format.js";
import { isolated } from "#lib/i18n.js";
import type { Translator } from "#lib/i18n.js";
import type { MissionUpdate } from "#lib/mission-page/mission-loader.svelte.js";
import { twoFigures, updateChange } from "#lib/mission-page/mission-update.js";

const UNIT_M: Readonly<Record<UnitSystem, number>> = {
  metric: 1000,
  imperial: 1609.344,
};

/**
 * What an update changes, in one sentence, and where the replay span
 * changes a second: in the present for one ready, in the past for one
 * shown. `missionSeconds` is the moment on show, if there is one.
 */
export function changeWords(
  t: Translator,
  formats: Formatters | undefined,
  units: UnitSystem,
  change: NonNullable<MissionUpdate["change"]>,
  missionSeconds: number | undefined,
  past: boolean,
): string {
  const { appearing, leaving, moved, trajectoryChanged, startsOver } =
    updateChange(change.from, change.to, missionSeconds);
  const [most] = moved;
  const sentences: string[] = [];
  for (const [names, key] of [
    [appearing, past ? "appeared" : "appears"],
    [leaving, past ? "left" : "leaves"],
  ] as const) {
    if (names.length === 0) continue;
    sentences.push(
      t(`updateNotice.${key}`, {
        count: names.length,
        vehicles: names.map((name) => isolated(name)),
      }),
    );
  }
  if (most !== undefined && formats !== undefined) {
    const values = {
      vehicle: isolated(most.name),
      distance: formats.distance(twoFigures(most.meters, UNIT_M[units]), units),
    };
    sentences.push(
      moved.length === 1
        ? t(past ? "updateNotice.moved" : "updateNotice.moves", values)
        : t(past ? "updateNotice.movedMost" : "updateNotice.movesMost", values),
    );
  } else if (sentences.length > 0) {
    // Who comes or goes says enough.
  } else if (trajectoryChanged) {
    sentences.push(
      t(past ? "updateNotice.elsewherePast" : "updateNotice.elsewhere"),
    );
  } else {
    sentences.push(
      t(past ? "updateNotice.detailsPast" : "updateNotice.details"),
    );
  }
  if (startsOver) {
    sentences.push(
      t(past ? "updateNotice.startedOver" : "updateNotice.startsOver"),
    );
  }
  return sentences.join(" ");
}

/** The notice's words, before the seconds left; "" where there is no notice. */
export function noticeWords(
  t: Translator,
  update: MissionUpdate,
  change: () => string,
  vehicleNames: (vehicleId: string) => string,
): string {
  const { notice } = update;
  switch (notice.state) {
    case "none":
      return "";
    case "downloading":
      return t("updateNotice.downloading");
    case "ready":
      return `${t("updateNotice.ready")} ${change()}`;
    case "waiting":
      return t("updateNotice.waiting");
    case "failed":
      return t("updateNotice.failed");
    case "shown": {
      const { forced } = notice;
      if (forced?.kind === "lost") {
        return t("updateNotice.updatedLost", {
          count: forced.vehicleIds.length,
          vehicles: forced.vehicleIds.map((id) => isolated(vehicleNames(id))),
        });
      }
      if (forced?.kind === "report") {
        return t("updateNotice.updatedReport", {
          vehicles: forced.vehicleIds.map((id) => isolated(vehicleNames(id))),
        });
      }
      return update.change === undefined
        ? t("updateNotice.updated")
        : `${t("updateNotice.updated")} ${change()}`;
    }
  }
}
