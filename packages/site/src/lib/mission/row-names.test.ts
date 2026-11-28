import { describe, expect, it } from "vitest";
import { rowNames } from "#lib/mission/row-names.js";

const names = (vehicles: Parameters<typeof rowNames>[0]) => [
  ...rowNames(vehicles).values(),
];

describe("the name a vehicle's row shows", () => {
  it("leaves out the words that begin every one of the rocket's own vehicles' names", () => {
    expect(
      names([
        { id: "booster", kind: "booster", name: "Falcon 9 booster" },
        {
          id: "upper-stage",
          kind: "upper-stage",
          name: "Falcon 9 second stage",
        },
        {
          id: "payload-batch",
          kind: "payload-batch",
          name: "Starlink satellites",
        },
      ]),
    ).toEqual(["Booster", "Second stage", "Starlink satellites"]);
    expect(
      names([
        { id: "a", kind: "booster", name: "Falcon Heavy side booster 1" },
        { id: "b", kind: "booster", name: "Falcon Heavy side booster 2" },
        { id: "c", kind: "booster", name: "Falcon Heavy center core" },
        { id: "d", kind: "upper-stage", name: "Falcon Heavy second stage" },
      ]),
    ).toEqual([
      "Side booster 1",
      "Side booster 2",
      "Center core",
      "Second stage",
    ]);
  });

  it("keeps names whole that share no first word, and a payload's whatever it begins with", () => {
    expect(
      names([
        { id: "booster", kind: "booster", name: "Super Heavy" },
        { id: "ship", kind: "ship", name: "Starship" },
        { id: "batch", kind: "payload-batch", name: "Starlink V3 satellites" },
      ]),
    ).toEqual(["Super Heavy", "Starship", "Starlink V3 satellites"]);
    // A payload named after the rocket does not make the rocket's words,
    // and is not shortened by them.
    expect(
      names([
        { id: "booster", kind: "booster", name: "Falcon 9 booster" },
        {
          id: "upper-stage",
          kind: "upper-stage",
          name: "Falcon 9 second stage",
        },
        { id: "payload", kind: "payload", name: "Falcon 9 test payload" },
      ]),
    ).toEqual(["Booster", "Second stage", "Falcon 9 test payload"]);
  });

  it("never shortens a name to nothing, nor on one vehicle's word alone", () => {
    // One of the rocket's vehicles says nothing of which words are the
    // rocket's.
    expect(
      names([{ id: "booster", kind: "booster", name: "Falcon 9 booster" }]),
    ).toEqual(["Falcon 9 booster"]);
    // Words that are one vehicle's whole name are not the rocket's alone.
    expect(
      names([
        { id: "ship", kind: "ship", name: "Starship" },
        { id: "booster", kind: "booster", name: "Starship booster" },
      ]),
    ).toEqual(["Starship", "Starship booster"]);
  });

  it("keeps every name whole where what is left of one would not read as a name", () => {
    // The words all the names begin with are not the whole of the
    // rocket's name: "9 booster" and "Heavy second stage" are not names.
    expect(
      names([
        { id: "booster", kind: "booster", name: "Falcon 9 booster" },
        {
          id: "upper-stage",
          kind: "upper-stage",
          name: "Falcon Heavy second stage",
        },
      ]),
    ).toEqual(["Falcon 9 booster", "Falcon Heavy second stage"]);
    // Nor is a bare number.
    expect(
      names([
        { id: "booster", kind: "booster", name: "Falcon 9 1" },
        {
          id: "upper-stage",
          kind: "upper-stage",
          name: "Falcon 9 second stage",
        },
      ]),
    ).toEqual(["Falcon 9 1", "Falcon 9 second stage"]);
  });
});
