# Site

The site is built with SvelteKit; see [ADR 0002](../adr/0002-sveltekit-for-the-site.md). It is designed for a desktop screen first and stays usable on recent phones.

## Pages

- **Home:** one mission on the globe, with lists of Upcoming, Active and Ended missions. The globe shows a mission that is in its live window if there is one (the one nearest its T-zero if there are several), and otherwise the next Upcoming mission. Long-running Active missions such as Roman appear in the Active list.
- **Missions:** every mission the site shows, at `/missions/`, in a table: its name, mission state, T-zero, rocket and launch site. Upcoming and Active missions are grouped on top and Ended ones below; within each group the rows open by T-zero, latest first, and the Mission, T-zero, Rocket and Launch site headings sort by that column, a second press turning the order round. Filters beside the table, in a sheet on a phone, narrow the list by mission state, rocket, launch site, a range of T-zero and whether reviewed, with beside each value how many missions it would show; a field finds missions by name. The whole view, filters, order and the name searched for, is in the page's address, so it can be shared, with "Copy link to this view", and back and forward move between views. The page reads the published mission list alone, never a mission's own files. A mission whose entry in the list does not yet give its rocket, launch site or whether it is reviewed (an entry published before the list carried them) is still listed, shows "Not listed yet" in those places, and is counted under a "Not listed yet" value of each of those filters. The header of every page with no globe links it, as "Missions".
- **Mission:** one page per mission. Its address can be shared and can point to a moment on the mission clock: one that has happened, or, for a mission that can be viewed live, one still to come, which opens as a preview.
- **Credits:** every data source and every third-party model, with the citation each requires, the heading typeface, Archivo, with its copyright line and license, and the Earth and Moon imagery, with these lines:
  - by day, Blue Marble: "NASA Earth Observatory";
  - by night, Black Marble 2016: "NASA Earth Observatory images by Joshua Stevens, using Suomi NPP VIIRS data from Miguel Román, NASA GSFC".

  - the Moon, the CGI Moon Kit's 2025 color map: "NASA's Scientific Visualization Studio", the credit its page asks for, with Ernie Wright (STC) and Noah Petro (NASA/GSFC), whom the page lists.

  The globe carries one short line for both Earth sets, "Earth imagery: NASA Earth Observatory". While the Moon is drawn, it also carries "Moon imagery: NASA's Scientific Visualization Studio", in the same form, beside the Earth's line, through CesiumJS's credit display. The globe keeps the short lines and the credits page carries the full ones. The note beside each set of tiles, in `packages/site/static/imagery/`, gives the source and the terms.
- **Status:** the state of every data source, as described in [live-mode.md](live-mode.md).
- **Privacy** and **About.**
- **FAQ:** the basis of the site's assumptions, out of the mission page's way. It holds how a model's orientation is worked out ([3d-view.md](3d-view.md), "Vehicles and imagery") and the site's other assumptions; the mission pages have little room for them. It is built before the public release. It is a page of its own, linked from the footer beside About, Credits, Privacy and Status, so that the many assumptions (orientation, estimated positions, sizes) have room without crowding About. Not yet decided: what else it holds. Candidates, assumptions the spec already makes: that a Predicted position is computed from the mission plan with no measurement of the vehicle; what marks a position approximate, such as a droneship's typical position or a heading known only as a quadrant; that a time of day counting from a T-zero known only to the minute is shown to the minute; what a mission not reviewed is; and how a model is sized and placed on its position.

  The entry on orientation, the question as its heading and the answer below it, is on the FAQ at `/about/faq/#orientation`. Every model it describes is the project's own, Roman's included, so "The models are the project's own simple shapes" holds for all of them. Its sentence on Roman says the pose is the site's working-out, within NASA's stated limits at every moment. SLS and Orion are pointed by the rules in [3d-view.md](3d-view.md), "Which way a model points".

  > **How does the site know which way a 3D model points?**
  >
  > It doesn't know for certain. None of the data the site uses says which way a vehicle points as it flies, so the site works it out from each vehicle's trajectory, by the kind of vehicle and the phase it is in, and for a space telescope from the Sun's direction. Under power, a vehicle points the way its engines must be pushing for it to fly the path it does. A booster with no power comes down tail first: a Falcon booster flies tail first for its whole coast, and a Super Heavy booster climbs nose first, then turns to fall tail first. With no power, a second stage, or a Starship ship before its deorbit burn, points along its motion. A Starship ship falling back after that burn holds its heat-shield side to the oncoming air. A spacecraft, Orion, points along its motion, even through its own small engine burns, whose push is too slight to read from its measured path; it meets the atmosphere heat shield first and hangs upright under its parachutes. A space telescope, Roman, keeps its solar panels toward the Sun, as NASA says they stay for its whole mission, and its telescope square to the Sun, the middle of the range NASA allows; which way around it is turned beyond that is the site's choice. A vehicle at rest stands upright. Where one of these rules gives way to another, the model takes a few seconds to turn instead of snapping.
  >
  > The models are not drawn at real size either. Each is drawn larger than life so that it can be seen, and at its real size only when the camera is close enough that its real size is the larger. Every vehicle of one rocket is drawn to the same scale, so they compare with each other but not with Earth. The models are the project's own simple shapes, made by a script from each vehicle's published length and width, with details such as fins and nozzles judged by eye.

While a mission is in its live window, its page links to the official stream. It does not embed the player.

A mission generated automatically, from history or before it flies, carries a note on its page that it has not been reviewed: "This mission was generated automatically and has not been reviewed." A mission written by hand is reviewed, and carries none. Staging and production both show generated missions nobody has reviewed, with the same note, because the site is meant to run as a largely automated process. The note says "reviewed" rather than "hand-checked", since "hand-checked" implies that a person looked at the data; the same word is used for missions generated from history.

A mission whose launch heading no source gives, only the quadrant of the compass it lay in, carries one short line on its page that says so, such as "Heading known only as northeasterly.", with the positions that heading shapes marked approximate ([flight-model.md](flight-model.md), "Launch direction and target orbit"). A mission drawn only as far as staging, whose heading no source gives at all, carries one line in the same place that says both, such as "Drawn only as far as staging, on a heading estimated only as southward; the rest of the flight is not drawn." Its heading is taken from Launch Library 2's orbit type when it names one, otherwise from the pad's usual direction, and marked approximate.

A past mission whose events come from Launch Library 2's timeline, because SpaceX's page for it has none, carries one line in the same place that says so: "The event times come from Launch Library 2's timeline, as the operator's page for this mission has none." The page says where the times came from because they are not the operator's ([data/README.md](../../data/README.md), "Events from Launch Library 2's timeline").

An Upcoming mission whose target orbit is taken from an earlier similar launch carries one line in the same place that names that launch and its date, such as "Orbit taken from Starlink Group 15-18, launched 2026-10-24." Its positions are not marked approximate for it, because a copied orbit is a prediction like any other, and every Predicted trajectory already carries the standing note. The published mission file carries the source launch's full T-zero instant; the line gives the date in UTC and has no link to the launch.

A flown mission whose second stage's target orbit was corrected from its own satellites' measured orbit carries one line in the same place, instead: "Orbit from its satellites' measured orbit (CelesTrak)." Its positions stay Predicted and are not marked approximate for it. The line gives no date, though the mission file carries the element sets' epoch.

## Text view

Every mission has a text view, so the information does not depend on the 3D view. It also serves devices where the 3D view fails. It shows the mission's lifecycle state, T-zero and the mission clock, each event with its time and whether it has passed, and for each vehicle its current phase, its label, and its altitude and speed. It says whether the mission is being viewed live, in replay or in preview. In a preview it says that the moment on show has not happened and that what it shows is the plan, or, for a Tracked position, the projection from its last measurement, and it shows no event later than live as passed.

## Look

- One palette and one heading typeface for every page, the mission page's panels and controls included.
- The palette is navy. Links, main buttons, a chosen option, the focus ring and the flown part of the replay timeline are in the blue of Earth's limb, `#8cc8ff`.
- Amber, `#f2b666`, is for what the globe draws of a vehicle's position, its marker and the part of its trajectory flown, and for the marks that stand for a marker in the page's lists and keys. It is never used for a link or a button, so a marker is never read as one.
- Headings are in Archivo, under the SIL Open Font License, as a subset the site serves itself. It is never loaded from Google or any other host. Running text is in the viewer's own interface typeface.
- A decorative sky, space and Earth drawn behind a page's content, is for the home page alone. Every other page's content sits on plain navy. The 3D view of a globe page is the page's subject, not such a sky, and this rule does not touch it.
- Text pages and the Missions page have a header across the page with the site's name, its navigation (Missions, About, FAQ and Status) and the settings. The header does not show a countdown. The globe pages keep the site name's box over the globe.

## Accessibility

The interface around the globe meets WCAG AA: keyboard operation, contrast, screen-reader labels, and support for reduced motion.

## Translation

- Translation support is built in from the start. English is the only language at first.
- All interface text lives in message files, with none written directly in components.
- Dates, times and numbers are formatted for the viewer's locale.
- Layout works right to left: use logical CSS properties, and mirror direction-dependent controls.

## Units and times

Metric by default, with an imperial switch. Times are shown in the viewer's local time and in UTC. A time of day that counts from a T-zero known only to the minute is shown to the minute, with a note saying so; times on the mission clock keep their seconds, since it counts from liftoff.

## Analytics and privacy

- Analytics is opt-in only, using PostHog's US Cloud. Nothing is collected and PostHog is not loaded until a visitor allows it, in a question that opens over every page but the privacy page on the first visit and is answered before the page behind can be used.
- Collected after acceptance: anonymous usage, as three events and no other, a page view for each page opened, `mission opened` with the mission's id, and `replay control used` with which control, once for each control while a mission is shown. Each carries PostHog's standard event properties, which are not personal data: the page and the one before it, with how far it was scrolled and how long it was open; the browser, operating system, device and screen; language and time zone; where the visitor came from, campaign tags and search words in the referrer included; and random ids kept in the browser. No person profiles; the site never says who a visitor is. The page is given by its whole address, query included. The Missions page keeps its view in its address, including any words a visitor searches for, so events sent from it may carry those words; the privacy page says so, and that the host, which sees the address of every page opened, may record them whether or not analytics are allowed. Changing the view on the Missions page is not a page view: a page view is sent only on moving to another page.
- PostHog receives the visitor's IP address with each request and discards it before the event is saved; PostHog may first use it to add an approximate location, such as country and city (PostHog's documentation, "Location data when IPs are discarded", read 2026-11-27).
- The visitor's choice is stored in their browser and can be changed at any time from the privacy page. Switching it off calls PostHog's opt-out and removes what PostHog kept in the browser.
- Analytics run only on the site's own address, `www.openlaunchtracker.org`, and staging's, so a fork's build, served anywhere else, asks nothing and sends nothing to the project's PostHog.
- No advertising and no other third-party trackers.
- Stay inside PostHog's free allowance, 1 million product-analytics events a month (posthog.com/pricing, read 2026-11-27); exceeding it needs the maintainer's approval.

## Names and marks

Refer to SpaceX, NASA and other organizations by name only. Use no logos, insignia or official artwork. NASA imagery and models that are NASA's own and not subject to copyright are allowed, credited to NASA, with insignia removed. NASA's media guidelines say its material is generally not subject to copyright in the United States, but some NASA media includes third parties' copyright-protected material, and NASA's insignia, logotype and identifiers are not in the public domain. Every page carries a notice that the project is not affiliated with or endorsed by them.
