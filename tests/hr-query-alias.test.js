import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { mapPlanRows } from "../dist/server/hr/query-compiler.js";
import { QueryService } from "../dist/server/hr/query-service.js";
import { writeExportWorkbook } from "../dist/server/hr/xlsx-export.js";

const EMPLOYEE = "0001";
const PRIMARY = "ROSTER";
// 128 字符的对象标识加上 ".NAME"，使查询引用超过达梦 128 字节的别名上限。
const JOINED = "D".repeat(128);
const LONG_FIELD = `${JOINED}.NAME`;

function published(id, fields) {
  return {
    id,
    schema: "HR_FIX",
    name: id,
    label: id,
    description: "",
    scope: "department",
    grain: "一人一行",
    sortFields: ["PSN_CODE"],
    fields: fields.map((name) => ({
      id: name, name, label: name, description: "", dataType: "VARCHAR", filterValues: false,
    })),
  };
}

function fixture() {
  const access = {
    departmentIds: ["010"],
    datasets: [
      published(PRIMARY, ["PSN_CODE", "DEPT_ID"]),
      published(JOINED, ["NAME", "DEPT_ID"]),
    ],
    relations: [{
      id: "roster_department",
      label: "部门",
      fromDataset: PRIMARY,
      fromField: "DEPT_ID",
      toDataset: JOINED,
      toField: "DEPT_ID",
      kind: "inner",
      cardinality: "many-to-one",
    }],
  };
  return { access };
}

test("超长联查字段在 SQL 中使用短别名，预览和 Excel 映射回原字段标识", async (t) => {
  const { access } = fixture();
  const queries = new QueryService({ access: async () => access, database: { query: async () => [] } });
  const query = { dataset: PRIMARY, joins: [{ relation: "roster_department" }], fields: [LONG_FIELD] };

  const plan = await queries.prepare(EMPLOYEE, query);
  const alias = plan.columnAliases[LONG_FIELD];
  assert.ok(alias);
  assert.notEqual(alias, LONG_FIELD);
  assert.ok(Buffer.byteLength(alias, "utf8") <= 128);
  assert.equal(plan.columns[0].id, LONG_FIELD);
  assert.match(plan.sql, /AS "hr_col_0"/u);
  assert.ok(!plan.sql.includes(`AS "${LONG_FIELD}"`));

  const preview = new QueryService({
    access: async () => access,
    database: { query: async () => [{ [alias]: "张三" }] },
  });
  const result = await preview.execute(EMPLOYEE, { query });
  assert.deepEqual(result.rows, [{ [LONG_FIELD]: "张三" }]);

  const directory = await mkdtemp(join(tmpdir(), "hr-alias-export-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "alias.xlsx");
  async function* rows() {
    yield { [alias]: "张三" };
  }
  assert.equal(await writeExportWorkbook(path, plan.columns, mapPlanRows(rows(), plan)), 1);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path);
  const sheet = workbook.getWorksheet("查询结果");
  assert.equal(sheet.getRow(1).getCell(1).value, "NAME");
  assert.equal(sheet.getRow(2).getCell(1).value, "张三");
});

test("未超过别名上限的字段保持原标识作为 SQL 别名", async () => {
  const { access } = fixture();
  const queries = new QueryService({ access: async () => access, database: { query: async () => [] } });
  const plan = await queries.prepare(EMPLOYEE, { dataset: PRIMARY, fields: ["PSN_CODE"] });
  assert.equal(plan.columnAliases.PSN_CODE, "PSN_CODE");
  assert.match(plan.sql, /AS "PSN_CODE"/u);
});
