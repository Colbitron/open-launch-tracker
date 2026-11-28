# SpaceX website file for Starlink Group 10-42

An extract of SpaceX's mission detail file for the mission whose link is `sl-10-42`, described in [data-sources.md](../../../../docs/spec/data-sources.md), saved by hand because SpaceX may change it without notice. It is the source of the event times in [`data/missions/sl-10-42.json`](../../../missions/sl-10-42.json), the first Falcon 9 mission in the repository, and of its launch site and landing.

This file is SpaceX's material, not data we produce, so the CC BY 4.0 license does not cover it. The file is kept, but not SpaceX's prose: since records here quote some of it, the sentences they quote are kept and the rest is cut ([below](#the-prose-cut-from-the-file)); everything else in the file is as received.

| File | Address | Fetched (UTC) |
|---|---|---|
| `mission-detail.json` | `https://content.spacex.com/api/spacex-website/missions/sl-10-42` | 2026-11-15 02:58:49 (request start) |

This one fetch was made for a snapshot, once, with curl, following no redirect, and answered HTTP 200 with `application/json`, 16,581 bytes, SHA-256 `f1770bdce10d4cc38ef6dc12f8ce039d73598e9a6e2d939cca1924e5b150271e`. The file here was those bytes, unchanged, until its prose was cut on 2026-11-20. A copy fetched on 2026-11-14 by the sweep that `data/README.md` describes ("Where the wordings came from") was byte-identical; that copy is not kept.

## What the file showed

- `missionId` is `sl-10-42` and `title` is "Starlink Mission". The file names no group and gives no orbit.
- The pre-launch timeline (entries 14873 to 14882) runs from the go for propellant load at 00:38:00 to "Falcon 9 liftoff" at 00:00:00. The post-launch timeline (entries 37665 to 37677), headed "All Times Approximate", runs from Max Q at 00:01:12 to "Starlink satellites deploy" at 01:03:31. Its booster events are an entry burn from 00:06:00 to 00:06:22, a landing burn from 00:07:56 and the landing at 00:08:19, with no boostback; its second stage's are two burns, 00:02:36 to 00:08:40 and 00:54:10 to 00:54:11, and fairing separation at 00:02:59.
- The text, written after the launch, says when and where it flew and where the booster landed: "On Thursday, July 9 at 5:25 a.m. ET, Falcon 9 launched 29 Starlink satellites to low-Earth orbit from Space Launch Complex 40 (SLC-40) at Cape Canaveral Space Force Station in Florida." and "Following stage separation, the first stage landed on the A Shortfall of Gravitas droneship, which was stationed in the Atlantic Ocean." (the `paragraphs`, with a link's markup left out of the first). It gives no direction of flight. These two sentences are all the file now keeps of its prose.
- `vehicleTrackerEnabled` is `false`.

## The prose cut from the file

On 2026-11-20 the file's `paragraphs` were cut to the sentences that `data/missions/sl-10-42.json` quotes, and nothing else in the file was changed: every other field, the order of the fields and the file's one-line layout are as received. Both paragraphs keep their `id` and their place, so a `paragraphs[n]` still names the same paragraph; neither is emptied.

| Paragraph | Kept | Cut |
|---|---|---|
| `12550` (`paragraphs[0]`) | All of it, one sentence, its link's markup included: when, the rocket and the pad | Nothing |
| `12551` (`paragraphs[1]`) | Its second sentence, on the booster's landing on the droneship | Its first sentence, on the booster's earlier flights |

| File | SHA-256 as received | SHA-256 now |
|---|---|---|
| `mission-detail.json` | `f1770bdce10d4cc38ef6dc12f8ce039d73598e9a6e2d939cca1924e5b150271e` (16,581 bytes) | `cc4f8d3f4a36c9d9a63127a121abb3772c99931cd11d86857e8f830fb76b8675` (16,304 bytes) |
