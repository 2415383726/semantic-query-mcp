import { numeric, QueryError, validateValue } from "./query-compiler.js";
import { relationKeys, type PublishedMetric, type PublishedRelation } from "./relations.js";
import { Catalog, DEPARTMENT_COLUMN, type FieldMetadata, type PublishedDataset, type RoleGrant } from "./catalog.js";
import { qualifiedName, type Database } from "./database.js";

export interface HrAccess {
  departmentIds: string[];
  datasets: PublishedDataset[];
  relations?: PublishedRelation[];
}

export interface DatabaseObject {
  name: string;
  description: string;
  kind: "table" | "view";
}

export interface DatabaseColumn {
  name: string;
  dataType: string;
  description: string;
}

export interface PublicationInput {
  name: string;
  label?: string;
  description?: string;
  scope: "department" | "shared";
  grain?: string;
  aliases?: string[];
  grainType?: PublishedDataset["grainType"];
  personField?: string;
  sortFields: string[];
  fields: (FieldMetadata & { name: string; label?: string; description?: string; filterValues?: boolean })[];
}

export class HrInputError extends Error {}

export class HrService {
  constructor(
    readonly database: Database,
    readonly catalog: Catalog,
    readonly businessSchema: string,
    readonly permissionSchema: string,
  ) {}

  async listObjects(): Promise<DatabaseObject[]> {
    const rows = await this.database.query(`
      SELECT objects.OBJECT_NAME, objects.OBJECT_KIND, comments.COMMENTS
      FROM (
        SELECT TABLE_NAME AS OBJECT_NAME, 'table' AS OBJECT_KIND FROM ALL_TABLES WHERE OWNER = ?
        UNION ALL
        SELECT VIEW_NAME AS OBJECT_NAME, 'view' AS OBJECT_KIND FROM ALL_VIEWS WHERE OWNER = ?
      ) objects
      LEFT JOIN ALL_TAB_COMMENTS comments ON comments.OWNER = ? AND comments.TABLE_NAME = objects.OBJECT_NAME
      ORDER BY objects.OBJECT_NAME
    `, [this.businessSchema, this.businessSchema, this.businessSchema]);
    return rows
      .filter((row) => this.businessSchema !== this.permissionSchema ||
        (row.OBJECT_NAME !== "MCP_HR_DATA_PERMISSION" && row.OBJECT_NAME !== "V_MCP_HR_EMPLOYEE_ROLE"))
      .map((row) => ({
        name: String(row.OBJECT_NAME),
        description: typeof row.COMMENTS === "string" ? row.COMMENTS : "",
        kind: row.OBJECT_KIND === "view" ? "view" : "table",
      }));
  }

  async listColumns(name: string): Promise<DatabaseColumn[]> {
    if (!(await this.listObjects()).some((object) => object.name === name)) {
      throw new HrInputError("数据库对象不存在。");
    }
    const rows = await this.database.query(`
      SELECT c.COLUMN_NAME, c.DATA_TYPE, notes.COMMENTS
      FROM ALL_TAB_COLUMNS c
      LEFT JOIN ALL_COL_COMMENTS notes
        ON notes.OWNER = c.OWNER AND notes.TABLE_NAME = c.TABLE_NAME AND notes.COLUMN_NAME = c.COLUMN_NAME
      WHERE c.OWNER = ? AND c.TABLE_NAME = ? ORDER BY c.COLUMN_ID
    `, [this.businessSchema, name]);
    return rows.map((row) => ({
      name: String(row.COLUMN_NAME),
      dataType: String(row.DATA_TYPE),
      description: typeof row.COMMENTS === "string" ? row.COMMENTS : "",
    }));
  }

  async listRoles(): Promise<{ id: string; name: string }[]> {
    const rows = await this.database.query(`
      SELECT ROLE_ID, MIN(ROLE_NAME) AS ROLE_NAME
      FROM ${qualifiedName(this.permissionSchema, "V_MCP_HR_EMPLOYEE_ROLE")}
      WHERE ROLE_ID IS NOT NULL GROUP BY ROLE_ID ORDER BY ROLE_ID
    `);
    return rows.map((row) => ({ id: String(row.ROLE_ID), name: String(row.ROLE_NAME ?? row.ROLE_ID) }));
  }

  async publish(input: PublicationInput): Promise<PublishedDataset> {
    const object = (await this.listObjects()).find((candidate) => candidate.name === input.name);
    if (!object) throw new HrInputError("数据库对象不存在。");
    const columns = new Map((await this.listColumns(input.name)).map((column) => [column.name, column]));
    if (input.scope === "department" && !columns.has(DEPARTMENT_COLUMN)) {
      throw new HrInputError("按部门授权的对象需要 DEPT_ID 字段。");
    }
    const fields = input.fields.map((field) => {
      const column = columns.get(field.name);
      if (!column) throw new HrInputError("所选字段不存在。");
      const descriptionOverride = field.description?.trim() || undefined;
      return {
        aliases: field.aliases, unit: field.unit, businessType: field.businessType, valueLabels: field.valueLabels,
        id: column.name,
        name: column.name,
        label: field.label?.trim() || column.name,
        description: descriptionOverride ?? column.description,
        descriptionOverride,
        dataType: column.dataType,
        filterValues: field.filterValues ?? false,
      };
    });
    const fieldIds = new Set(fields.map((field) => field.id));
    if (fields.length === 0 || fields.length !== fieldIds.size) {
      throw new HrInputError("至少发布一个字段，且字段不能重复。");
    }
    if (input.personField && !fieldIds.has(input.personField)) throw new HrInputError("人员标识必须是已发布字段。");
    if (input.sortFields.some((field) => !fieldIds.has(field)) ||
        new Set(input.sortFields).size !== input.sortFields.length) {
      throw new HrInputError("分页排序字段必须是已发布字段，且不能重复。");
    }
    const descriptionOverride = input.description?.trim() || undefined;
    const dataset: PublishedDataset = {
      aliases: input.aliases, grainType: input.grainType, personField: input.personField,
      id: object.name,
      schema: this.businessSchema,
      name: object.name,
      label: input.label?.trim() || object.name,
      description: descriptionOverride ?? object.description,
      descriptionOverride,
      scope: input.scope,
      grain: input.grain?.trim() ?? "",
      sortFields: input.sortFields,
      fields,
    };
    this.catalog.saveDataset(dataset);
    return dataset;
  }

  async grant(roleId: string, grants: readonly RoleGrant[]): Promise<void> {
    if (!(await this.listRoles()).some((role) => role.id === roleId)) {
      throw new HrInputError("角色不存在。");
    }
    if (new Set(grants.map((grant) => grant.datasetId)).size !== grants.length) {
      throw new HrInputError("发布对象不能重复。");
    }
    for (const grant of grants) {
      const dataset = this.catalog.findDataset(grant.datasetId);
      const visible = new Set(dataset?.fields.map((field) => field.id));
      if (!dataset || dataset.scope !== "department" || grant.fieldIds.length === 0 ||
          grant.fieldIds.some((id) => !visible.has(id)) || new Set(grant.fieldIds).size !== grant.fieldIds.length) {
        throw new HrInputError("角色只能获准访问已发布的业务对象及其字段。");
      }
    }
    this.catalog.replaceGrants(roleId, grants);
  }

  publishRelation(relation: PublishedRelation): void {
    const from = this.catalog.findDataset(relation.fromDataset);
    const to = this.catalog.findDataset(relation.toDataset);
    const keys = relationKeys(relation);
    if (relation.fromDataset === relation.toDataset || keys.some((key) =>
      !from?.fields.some(({ id }) => id === key.fromField) || !to?.fields.some(({ id }) => id === key.toField)) ||
      new Set(keys.map(k => JSON.stringify([k.fromField, k.toField]))).size !== keys.length) {
      throw new HrInputError("联查需要两个不同的发布对象和已发布的匹配字段。");
    }
    this.catalog.saveRelation(relation);
  }

  publishMetric(metric: PublishedMetric): void {
    const fields = this.catalog.findDataset(metric.datasetId)?.fields;
    const measure = fields?.find(field => field.id === metric.field);
    const condition = fields?.find(field => field.id === metric.condition?.field);
    if (!measure || (metric.condition && !condition)) throw new HrInputError("统计指标需要已发布的对象和字段。");
    if ((metric.op === "sum" || metric.op === "avg") && !numeric.test(measure.dataType))
      throw new HrInputError("求和和平均需要数值字段。");
    if (metric.condition && condition) {
      try {
        validateValue(condition, metric.condition.value);
      } catch (error) {
        if (error instanceof QueryError) throw new HrInputError(error.message);
        throw error;
      }
    }
    this.catalog.saveMetric(metric);
  }

  removeDataset(id: string): void {
    this.catalog.removeDataset(id);
  }

  removeRelation(id: string): void {
    this.catalog.removeRelation(id);
  }

  removeMetric(datasetId: string, id: string): void {
    this.catalog.removeMetric(datasetId, id);
  }

  async access(employeeId: string): Promise<HrAccess> {
    const [roles, departments] = await Promise.all([
      this.database.query(
        `SELECT DISTINCT ROLE_ID FROM ${qualifiedName(this.permissionSchema, "V_MCP_HR_EMPLOYEE_ROLE")}
         WHERE PSN_CODE = ? AND ROLE_ID IS NOT NULL`,
        [employeeId],
      ),
      this.database.query(
        `SELECT DISTINCT DEPT_ID FROM ${qualifiedName(this.permissionSchema, "MCP_HR_DATA_PERMISSION")}
         WHERE PSN_CODE = ? AND DEPT_ID IS NOT NULL`,
        [employeeId],
      ),
    ]);
    const grants = new Map<string, Set<string>>();
    for (const role of roles) {
      for (const grant of this.catalog.grants(String(role.ROLE_ID))) {
        const fields = grants.get(grant.datasetId) ?? new Set<string>();
        for (const field of grant.fieldIds) fields.add(field);
        grants.set(grant.datasetId, fields);
      }
    }
    const datasets: PublishedDataset[] = [];
    for (const dataset of this.catalog.datasets()) {
      if (dataset.schema !== this.businessSchema) continue;
      if (dataset.scope === "shared") {
        datasets.push(dataset);
        continue;
      }
      const permit = grants.get(dataset.id);
      if (!permit) continue;
      const fields = dataset.fields.filter((field) => permit.has(field.id));
      if (fields.length > 0) datasets.push({ ...dataset, fields,
        personField: dataset.personField && permit.has(dataset.personField) ? dataset.personField : undefined });
    }
    const allowedFields = new Map(datasets.map(({ id, fields }) => [id, new Set(fields.map((field) => field.id))]));
    const relations = this.catalog.relations().filter((relation) =>
      relationKeys(relation).every(key => allowedFields.get(relation.fromDataset)?.has(key.fromField) &&
        allowedFields.get(relation.toDataset)?.has(key.toField)));
    const metrics = new Map<string, PublishedMetric[]>();
    for (const metric of this.catalog.metrics()) {
      const fields = allowedFields.get(metric.datasetId);
      if (!fields?.has(metric.field) || (metric.condition && !fields.has(metric.condition.field))) continue;
      const entries = metrics.get(metric.datasetId) ?? [];
      entries.push(metric);
      metrics.set(metric.datasetId, entries);
    }
    return {
      departmentIds: departments.map((row) => String(row.DEPT_ID)),
      datasets: datasets.map((dataset) => ({
        ...dataset,
        metrics: metrics.get(dataset.id) ?? [],
      })),
      relations,
    };
  }

  async close(): Promise<void> {
    this.catalog.close();
    await this.database.close?.();
  }
}
