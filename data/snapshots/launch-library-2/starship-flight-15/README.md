# Launch Library 2 response for Starship Flight 15, excerpt

An excerpt of one Launch Library 2 launches response, described under "Launch Library 2" in [data-sources.md](../../../../docs/spec/data-sources.md). It is the test fixture for the Launch Library 2 reader in [packages/convex/src/launch-library-2](../../../../packages/convex/src/launch-library-2).

It is an extract, not the response as received (see "License" in [data/README.md](../../../README.md)). It keeps the response's structure, every field the reader reads and a few it does not (`count`, `previous`, `response_mode`, the `abbrev` of `status` and of `net_precision`, `probability`, the ship's `name`, each landing's `landing_location` and `type`, and `mission.orbit`), so the tests can show that a field the reader does not use may change. Everything else is removed, including the editors' `updates`, every image and infographic, and the long descriptive texts. Every value that remains is as received; the file is written with indentation for reading, not byte for byte.

| File | Full response's address | Full response fetched (UTC) |
|---|---|---|
| `launches-detailed-excerpt.json` | `https://ll.thespacedevs.com/2.3.0/launches/?search=Starlink%20Group%2031-2&mode=detailed&limit=1` (the production host) | 2026-11-14, after 02:11 |

The fetch time is known only to the day and from the record itself: its `last_updated` is 2026-11-14T02:11:54Z, and no response headers were saved.

## Terms

Credit: Launch Library 2, by The Space Devs (https://thespacedevs.com).

This file is The Space Devs' material under their terms, not data we produce, so the CC BY 4.0 license does not cover it. Their terms are in their FAQ on GitHub, https://github.com/TheSpaceDevs/Tutorials/blob/main/faqs/faq_TSD.md, not on their website. Read on 2026-11-14, it says:

- "You are free to use the data in any way, shape, or form, and share what you create with it."
- "Please refrain from forwarding it without adding value."
- "Attribution is not mandatory, but is encouraged and appreciated."

They publish no license text. That is why this is an excerpt rather than the response forwarded as it came. Material the response links to, such as images, keeps its own terms; none of it is saved here. The excerpt and the tables drawn from it are kept, credited to The Space Devs, who allow reuse and encourage credit.

## What the response showed

- One result, `count` 1: launch `0f867f0c-5422-4d44-93b8-d7faaae7019b`, "Starship | Starlink Group 31-2 (Starship Flight 15)". `next` is `null`, so it was the only page.
- `status`: id 9, "Payload Deployed" (abbreviation "Deployed"), as last updated at 02:11:54, 3 hours 24 minutes after T-zero. It is the only launch status in the file.
- `net` is 2026-11-13T22:47:36Z, the same instant as the SpaceX countdown file's T-zero, with `net_precision` id 0, "Second". The window is 2026-11-13T22:45:00Z to 2026-11-14T00:00:00Z.
- `failreason` is an empty string, not `null`.
- `pad`: id 235, "Orbital Launch Pad 2", latitude 25.99677 and longitude -97.15799, numbers rather than strings. They are the values [data/sites.json](../../../sites.json) took from the development host for the same pad.
- `rocket.launcher_stage` holds Booster 22. Its landing has `attempt` true and `success` false, while its description says the booster "did not attempt a return back to the launch site at Starbase and splashed down in the Gulf of Mexico instead, due to an abort triggered before landing burn". So the flags are the editors' judgment, and the description alone carries the nuance.
- `rocket.spacecraft_stage` holds Ship 42. Its landing has `attempt` true and `success` `null`, not yet reported, and the description "Ship 42 will attempt to return to its launch site at Starbase."
- Both landings name the landing location "Orbital Launch Mount B", at latitude 25.996603 and longitude -97.158251: the pair data/sites.json mentions as unconfirmed, about 30 m from the pad's.
- `mission.orbit` is a category only: "Low Earth Orbit" ("LEO").
- The full response also held much the reader does not use and this excerpt leaves out, such as Launch Library 2's own event timeline relative to `net`, the editors' updates, webcast links and launch counts.
