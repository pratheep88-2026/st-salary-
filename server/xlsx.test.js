import test from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { createXlsxBuffer } from "./xlsx.js";

test("creates an Excel workbook with worksheet relationships and escaped inline values", () => {
  const buffer = createXlsxBuffer([
    { name: "Staff", rows: [["name", "dailySalary"], ["A & <B>", 700]] },
    { name: "Daily Salary Records", rows: [["id", "status"], ["staff_2026-01-02", "pending"]] },
  ]);
  const files = unzipSync(new Uint8Array(buffer));
  const workbook = strFromU8(files["xl/workbook.xml"]);
  const staffSheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  const relationships = strFromU8(files["xl/_rels/workbook.xml.rels"]);

  assert.match(workbook, /name="Staff"/);
  assert.match(workbook, /name="Daily Salary Records"/);
  assert.match(relationships, /worksheets\/sheet2\.xml/);
  assert.match(staffSheet, /A &amp; &lt;B&gt;/);
  assert.match(staffSheet, /<v>700<\/v>/);
});

test("rejects an empty worksheet list", () => {
  assert.throws(() => createXlsxBuffer([]), /at least one worksheet/);
});
