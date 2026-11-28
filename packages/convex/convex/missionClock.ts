import { missionClockSeconds } from "@open-launch-tracker/flight-model";
import { v } from "convex/values";
import { internalQuery } from "./_generated/server";

/**
 * Places an instant on a mission's mission clock with the flight model, as
 * computing Predicted trajectories will. Internal: browsers never call Convex.
 */
export const seconds = internalQuery({
  args: { instantMs: v.number(), tZeroMs: v.number() },
  returns: v.number(),
  handler: (_ctx, { instantMs, tZeroMs }) =>
    missionClockSeconds({ instantMs, tZeroMs }),
});
