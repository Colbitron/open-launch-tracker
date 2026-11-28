/**
 * CelesTrak's orbit data in CSV, the format its usage policy asks for, as
 * the records its JSON format gives, so that one reader
 * (`readCelesTrakOrbitData`) reads both. The first row names the columns,
 * with the OMM keywords the JSON uses as keys, and each further row is one
 * element set. A cell in one of the columns the JSON gives as a number,
 * such as `.60182937E-3` for `BSTAR`, becomes that number; any other cell,
 * and a number cell that does not read as one, stays text, so that the
 * reader reports it. Quoting follows RFC 4180, which CelesTrak's answers
 * have needed none of so far.
 */

/** The columns CelesTrak's JSON gives as numbers. */
const NUMBER_COLUMNS: ReadonlySet<string> = new Set([
  "MEAN_MOTION",
  "ECCENTRICITY",
  "INCLINATION",
  "RA_OF_ASC_NODE",
  "ARG_OF_PERICENTER",
  "MEAN_ANOMALY",
  "EPHEMERIS_TYPE",
  "NORAD_CAT_ID",
  "ELEMENT_SET_NO",
  "REV_AT_EPOCH",
  "BSTAR",
  "MEAN_MOTION_DOT",
  "MEAN_MOTION_DDOT",
]);
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
/** More columns than this is not an answer of CelesTrak's. */
const MAX_COLUMNS = 100;

export type CsvRecords =
  | { ok: true; records: Record<string, string | number>[] }
  | { ok: false; reason: string };

/** The records of a CSV answer, or why it is not one. */
export function csvRecords(text: string): CsvRecords {
  const rows = csvRows(text.replace(/^\uFEFF/, ""));
  if (!rows.ok) return rows;
  const [header, ...body] = rows.rows;
  if (header === undefined || header.every((cell) => cell === "")) {
    return { ok: false, reason: "the answer has no header row." };
  }
  if (header.length > MAX_COLUMNS) {
    return {
      ok: false,
      reason: `the header row has ${String(header.length)} columns, more than ${String(MAX_COLUMNS)}.`,
    };
  }
  const seen = new Set<string>();
  for (const name of header) {
    if (name === "" || seen.has(name) || !/^[A-Z0-9_]+$/.test(name)) {
      return {
        ok: false,
        reason:
          "the header row's column names are not distinct OMM keywords in capitals.",
      };
    }
    seen.add(name);
  }
  const records: Record<string, string | number>[] = [];
  for (const [index, row] of body.entries()) {
    if (row.length !== header.length) {
      return {
        ok: false,
        reason: `row ${String(index + 2)} has ${String(row.length)} cells where the header row names ${String(header.length)} columns.`,
      };
    }
    // Column names are capitals, digits and underscores, so none is
    // "__proto__"; the record has no prototype regardless.
    const record = Object.create(null) as Record<string, string | number>;
    for (const [column, name] of header.entries()) {
      const cell = row[column] ?? "";
      record[name] =
        NUMBER_COLUMNS.has(name) && NUMBER.test(cell) ? Number(cell) : cell;
    }
    records.push({ ...record });
  }
  return { ok: true, records };
}

/**
 * The rows of a CSV text, each a list of cells. A final line break ends
 * the last row; blank lines are skipped. In a quoted cell, `""` is a quote;
 * its closing quote must end the cell, so that only a comma, a line break or
 * the end of the text may follow it.
 */
function csvRows(
  text: string,
): { ok: true; rows: string[][] } | { ok: false; reason: string } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let wasQuoted = false;
  const endRow = () => {
    row.push(cell);
    if (!(row.length === 1 && row[0] === "" && !wasQuoted)) rows.push(row);
    row = [];
    cell = "";
    wasQuoted = false;
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (quoted) {
      if (char === '"') {
        const next = text[i + 1];
        if (next === '"') {
          cell += '"';
          i += 1;
        } else if (
          next === undefined ||
          next === "," ||
          next === "\n" ||
          next === "\r"
        ) {
          quoted = false;
        } else {
          return {
            ok: false,
            reason:
              "a quoted cell's closing quote is followed by something other than a comma, a line break or the end of the text.",
          };
        }
      } else cell += char;
      continue;
    }
    if (char === '"') {
      if (cell !== "") {
        return {
          ok: false,
          reason: "a quote appears inside an unquoted cell.",
        };
      }
      quoted = true;
      wasQuoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
      wasQuoted = false;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      endRow();
    } else cell += char;
  }
  if (quoted) return { ok: false, reason: "a quoted cell is never closed." };
  if (cell !== "" || row.length > 0 || wasQuoted) endRow();
  return { ok: true, rows };
}
