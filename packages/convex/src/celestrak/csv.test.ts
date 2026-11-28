// The CSV reader's quoting, by RFC 4180: a doubled quote inside a quoted cell
// is a quote, and a quoted cell ends at its closing quote.
import { expect, test } from "vitest";
import { csvRecords } from "./csv";

test('reads quoted cells, with "" as a quote, and refuses anything after a closing quote but a comma or a line break', () => {
  expect(
    csvRecords('OBJECT_NAME,NORAD_CAT_ID\r\n"A, ""B""",69943\r\n"C",1'),
  ).toEqual({
    ok: true,
    records: [
      { OBJECT_NAME: 'A, "B"', NORAD_CAT_ID: 69943 },
      { OBJECT_NAME: "C", NORAD_CAT_ID: 1 },
    ],
  });
  for (const junk of [
    'OBJECT_NAME,NORAD_CAT_ID\r\n"A"x,1\r\n',
    'OBJECT_NAME,NORAD_CAT_ID\r\n"A" ,1\r\n',
    'OBJECT_NAME,NORAD_CAT_ID\r\n1,"2"3\r\n',
  ])
    expect(csvRecords(junk), junk).toEqual({
      ok: false,
      reason:
        "a quoted cell's closing quote is followed by something other than a comma, a line break or the end of the text.",
    });
});
