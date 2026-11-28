// The words for how a position is known, as message keys: one place, so
// the text view, the announcements and the key all say the same, and the
// same as the text beside a marker in the 3D view, which is built from
// these messages too.
import type { PositionLabel } from "@open-launch-tracker/flight-model";

export function positionMessage({
  kind,
  approximate,
}: Pick<PositionLabel, "kind" | "approximate">) {
  if (kind === "Tracked") {
    return approximate
      ? ("position.trackedApproximate" as const)
      : ("position.tracked" as const);
  }
  return approximate
    ? ("position.predictedApproximate" as const)
    : ("position.predicted" as const);
}
