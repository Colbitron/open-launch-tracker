/**
 * Launches responses for the tests, built from the Flight 15 excerpt in
 * data/snapshots/launch-library-2/starship-flight-15, which is left as it is.
 *
 * - `flight15Page` is the excerpt with the fields it leaves out and the
 *   reader now reads added, with the values the main service gave for the
 *   same launch on 2026-11-15 (short quotations): the rocket's
 *   configuration name, the mission's name and type, the one info URL, one update's
 *   info URL (the update's other fields left out), and each landing
 *   location's id, abbreviation and downrange distance. The id is 53, as
 *   data/launch-library-2-landing-locations.json gives Orbital Launch
 *   Mount B. Its `launch_designator` is `null`, as the main service gave
 *   it then.
 * - `inventedPageWithPersonalFields` is `flight15Page` under an invented id
 *   and name, naming invented people wherever the saved answers named
 *   real ones (`INVENTED_PERSONAL_TEXT`): every name in it is made up. It
 *   stands for an answer that names people.
 */
import excerpt from "../../../../data/snapshots/launch-library-2/starship-flight-15/launches-detailed-excerpt.json";

const SPACEX_PAGE = "https://www.spacex.com/launches/starship-flight-15";

const [launch] = excerpt.results;
if (!launch) throw new Error("The Flight 15 excerpt has no launch.");

const landingAdded = <T extends { landing: { landing_location: object } }>(
  stage: T,
) => ({
  ...stage,
  landing: {
    ...stage.landing,
    landing_location: {
      ...stage.landing.landing_location,
      id: 53,
      abbrev: "OLM-B",
    },
    downrange_distance: 0,
  },
});

export const flight15Page = {
  ...excerpt,
  results: [
    {
      ...launch,
      info_urls: [{ url: SPACEX_PAGE }],
      updates: [{ info_url: SPACEX_PAGE }],
      launch_designator: null,
      mission: {
        ...launch.mission,
        name: "Starlink Group 31-2 (Starship Flight 15)",
        type: "Communications",
      },
      rocket: {
        configuration: { name: "Starship" },
        launcher_stage: launch.rocket.launcher_stage.map(landingAdded),
        spacecraft_stage: launch.rocket.spacecraft_stage.map(landingAdded),
      },
    },
  ],
};

/**
 * Invented people, in every place the saved answers named someone: an
 * editor's username and picture, a crew member's name and birthday, the
 * same name in a webcast's title and description, an agency head, a
 * photographer's credit, and a social media account among the links. None
 * of it may be stored.
 */
export const INVENTED_PERSONAL_TEXT = [
  "invented-editor-qx7",
  "https://example.org/profile/invented-editor-qx7.png",
  "Invented Astronaut Zorvath",
  "1970-01-02",
  "CEO: Invented Head Quorin",
  "Invented Photographer Ulbrecht",
  "https://x.com/invented_account_qx7",
] as const;

const [editor, picture, astronaut, birthday, head, photographer, account] =
  INVENTED_PERSONAL_TEXT;
const [flight15] = flight15Page.results;
if (!flight15) throw new Error("flight15Page has no launch.");

/** SpaceX's own page for the invented launch, which is kept. */
export const INVENTED_SPACEX_PAGE = "https://www.spacex.com/launches/invented";

export const inventedPageWithPersonalFields = {
  ...flight15Page,
  results: [
    {
      ...flight15,
      id: "11111111-2222-4333-8444-555555555555",
      name: "Invented launch",
      image: { credit: photographer, image_url: "https://example.org/a.jpg" },
      launch_service_provider: { name: "SpaceX", administrator: head },
      mission: {
        ...flight15.mission,
        agencies: [{ name: "Invented Agency", administrator: head }],
      },
      vid_urls: [
        {
          url: "https://example.org/watch",
          title: `Launch with ${astronaut}`,
          description: `${astronaut} flies.`,
        },
      ],
      info_urls: [{ url: INVENTED_SPACEX_PAGE }, { url: account }],
      updates: [
        {
          id: 1,
          comment: "Invented comment.",
          info_url: INVENTED_SPACEX_PAGE,
          created_by: editor,
          profile_image: picture,
          created_on: "2026-11-14T00:00:00Z",
        },
        {
          id: 2,
          comment: "Another invented comment.",
          info_url: account,
          created_by: editor,
          profile_image: picture,
          created_on: "2026-11-14T00:01:00Z",
        },
        {
          id: 3,
          comment: "A third, with no link.",
          info_url: null,
          created_by: editor,
          profile_image: picture,
          created_on: "2026-11-14T00:02:00Z",
        },
      ],
      rocket: {
        ...flight15.rocket,
        spacecraft_stage: flight15.rocket.spacecraft_stage.map((stage) => ({
          ...stage,
          launch_crew: [
            {
              id: 1,
              role: { role: "Commander" },
              astronaut: { name: astronaut, date_of_birth: birthday },
            },
          ],
          landing_crew: [],
          onboard_crew: [],
        })),
      },
    },
  ],
};
