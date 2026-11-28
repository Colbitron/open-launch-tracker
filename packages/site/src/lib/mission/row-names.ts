// The name a vehicle's row shows. A row in the text view is narrow, a phone's
// width or a wide screen's panel, and a name such as "Falcon 9 second stage"
// takes two of its lines; so a row shows a shorter one, for the eye alone.
// The vehicle's full name stays everywhere else, and is what assistive
// technology reads in the row too.
//
// The short name is made by one rule, from the names in the mission file
// and nothing else: the words that begin the name of every one of the
// rocket's own vehicles are left out. Those words name the rocket, which
// the mission's name above the rows already says: "Falcon 9 booster" and
// "Falcon 9 second stage" are "Booster" and "Second stage". Nothing is put
// in that the name does not hold, so a short name is always the end of the
// full one. Names that share no first word, such as "Super Heavy" and
// "Starship", stay whole.
//
// The words are left out only when what is left of every one of those names
// begins with a lowercase letter, as "booster" and "second stage" do. The
// words that begin all the names are not always the rocket's whole name:
// "Falcon 9 booster" beside "Falcon Heavy second stage" share only
// "Falcon", and "9 booster" and "Heavy second stage" are not names. What is
// left of a name after the rocket's is what the vehicle is, a common noun,
// where the rest of a rocket's name is a number, a model or a proper noun;
// so a remainder that begins with anything but a lowercase letter keeps
// every name whole.
import type { MissionVehicle } from "@open-launch-tracker/flight-model";

/**
 * The kinds of vehicle that are a rocket's own (docs/spec/product.md, "What
 * is followed"). A payload's name is its own, not the rocket's, so it is
 * neither shortened nor asked what the rocket is called.
 */
const ROCKETS_OWN = new Set<MissionVehicle["kind"]>([
  "booster",
  "upper-stage",
  "ship",
]);

const words = (name: string) => name.trim().split(/\s+/u);

/** A remainder that reads as a name on its own: one that begins in lowercase. */
const LOWERCASE_FIRST = /^\p{Ll}/u;

/**
 * The name each vehicle's row shows, by vehicle id.
 *
 * With fewer than two of the rocket's own vehicles there is nothing to
 * say which words are the rocket's, and every name stays whole. So does
 * every name where one of them would be left with nothing that begins with
 * a lowercase letter: with no word, as "Starship" would be beside "Starship
 * booster", whose name the words then are; or with a number or a capital,
 * as "Falcon 9 booster" and "Falcon Heavy second stage" would be. The
 * first letter left is made a capital, by Unicode's own mapping: the names
 * are the data's, in the data's language, whatever the interface's is. A
 * language that writes its nouns with a capital, or a script with no
 * lowercase, keeps its names whole: a longer name, not a wrong one.
 */
export function rowNames(
  vehicles: readonly Pick<MissionVehicle, "id" | "kind" | "name">[],
): ReadonlyMap<string, string> {
  const own = vehicles
    .filter(({ kind }) => ROCKETS_OWN.has(kind))
    .map(({ name }) => words(name));
  let shared = 0;
  if (own.length >= 2) {
    const shortest = Math.min(...own.map((name) => name.length));
    while (
      shared < shortest &&
      own.every((name) => name[shared] === own[0]?.[shared])
    ) {
      shared += 1;
    }
    const readsAsAName = own.every((name) =>
      LOWERCASE_FIRST.test(name.slice(shared).join(" ")),
    );
    if (!readsAsAName) shared = 0;
  }
  return new Map(
    vehicles.map(({ id, kind, name }) => {
      if (shared === 0 || !ROCKETS_OWN.has(kind)) return [id, name];
      const rest = words(name).slice(shared).join(" ");
      const [first = ""] = rest;
      return [id, first.toUpperCase() + rest.slice(first.length)];
    }),
  );
}
