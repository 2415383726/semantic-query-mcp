import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { test } from "node:test";
import { createExportService } from "../dist/server/hr/export-service.js";
import { QueryService } from "../dist/server/hr/query-service.js";

const EMPLOYEE = "0001";
const PRIMARY = "ROSTER";
const JOINED = "DEPARTMENTS";
const NAME = "NAME";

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
  const primary = published(PRIMARY, ["PSN_CODE", "NAME", "DEPT_ID"]);
  const joined = published(JOINED, ["DEPT_ID", "NAME"]);
  const access = {
    departmentIds: ["010"],
    datasets: [primary, joined],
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
  const database = {
    async query() {
      return [];
    },
    async *stream() {
      yield { PSN_CODE: "0001", NAME: "张三" };
    },
  };
  return { access, database, primary, joined };
}

async function waitCompleted(service, exportId) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const status = await service.status(EMPLOYEE, exportId);
    if (status.status === "completed") return status;
    assert.notEqual(status.status, "failed", status.message);
    await setTimeout(10);
  }
  assert.fail("导出任务未在时限内完成");
}

test("撤销主表同名字段后，已生成导出的旧链接返回 403", async (t) => {
  const { access, database, primary, joined } = fixture();
  const queries = new QueryService({ access: async () => access, database });
  const query = {
    dataset: PRIMARY,
    joins: [{ relation: "roster_department" }],
    fields: ["PSN_CODE", NAME],
    filter: { field: NAME, op: "eq", value: "张三" },
    orderBy: [{ field: "PSN_CODE" }],
  };

  const reference = await queries.execute(EMPLOYEE, { query, validateOnly: true });
  const prepared = queries.resolve(EMPLOYEE, reference.queryRef);
  assert.deepEqual(prepared.pinnedFields.NAME, { dataset: PRIMARY, field: NAME });
  assert.deepEqual(prepared.pinnedFields.PSN_CODE, { dataset: PRIMARY, field: "PSN_CODE" });

  const stateDir = await mkdtemp(join(tmpdir(), "hr-export-revocation-"));
  const service = createExportService({ stateDir, publicBaseUrl: "https://example.test/", queries, database });
  t.after(async () => {
    await service.close();
    await rm(stateDir, { recursive: true, force: true });
  });

  const job = service.enqueue(EMPLOYEE, reference.queryRef);
  const completed = await waitCompleted(service, job.exportId);
  assert.equal(completed.rows, 1);
  assert.ok((await service.downloadPath(EMPLOYEE, job.exportId)).endsWith(".xlsx"));

  // 主表 NAME 撤权，联查表仍有同名字段；不固定来源时旧实现会回退到联查表并通过校验。
  primary.fields = primary.fields.filter(({ id }) => id !== NAME);
  assert.ok(joined.fields.some(({ id }) => id === NAME));
  const fallback = await queries.prepare(EMPLOYEE, query);
  assert.deepEqual(fallback.query.pinnedFields.NAME, { dataset: JOINED, field: NAME });
  await assert.rejects(service.status(EMPLOYEE, job.exportId), (error) => error.status === 403);
  await assert.rejects(service.downloadPath(EMPLOYEE, job.exportId), (error) => error.status === 403);
});
