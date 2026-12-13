export type DatasetScope = "department" | "shared";
export type GrainType = "person" | "record" | "reference";
export type RelationKind = "inner" | "left";
export type RelationCardinality = "one-to-one" | "many-to-one" | "one-to-many" | "many-to-many";
export type MetricOp = "count" | "countDistinct" | "sum" | "avg" | "min" | "max";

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

export interface PublishedField {
  id: string;
  name: string;
  label: string;
  description: string;
  descriptionOverride?: string;
  dataType: string;
  filterValues: boolean;
  aliases?: string[];
  unit?: string;
  businessType?: string;
  valueLabels?: Record<string, string>;
}

export interface PublishedDataset {
  id: string;
  schema: string;
  name: string;
  label: string;
  description: string;
  descriptionOverride?: string;
  scope: DatasetScope;
  grain: string;
  grainType?: GrainType;
  aliases?: string[];
  personField?: string;
  sortFields: string[];
  fields: PublishedField[];
}

export interface RoleSummary {
  id: string;
  name: string;
}

export interface RoleGrant {
  datasetId: string;
  fieldIds: string[];
}

export interface RelationKeyPair {
  fromField: string;
  toField: string;
}

export interface PublishedRelation {
  id: string;
  label: string;
  fromDataset: string;
  fromField: string;
  toDataset: string;
  toField: string;
  extraKeys?: RelationKeyPair[];
  kind: RelationKind;
  cardinality: RelationCardinality;
}

export interface MetricCondition {
  field: string;
  value: string | number;
}

export interface PublishedMetric {
  id: string;
  datasetId: string;
  field: string;
  label: string;
  description: string;
  condition?: MetricCondition;
  op: MetricOp;
}

export interface PublicationPayload {
  name: string;
  label?: string;
  description?: string;
  scope: DatasetScope;
  grain?: string;
  grainType?: GrainType;
  aliases?: string[];
  personField?: string;
  sortFields: string[];
  fields: {
    name: string;
    label?: string;
    description?: string;
    aliases?: string[];
    unit?: string;
    businessType?: string;
    valueLabels?: Record<string, string>;
    filterValues?: boolean;
  }[];
}

export type NavSection = "overview" | "publications" | "roles" | "relationships" | "metrics";

export const NUMERIC_DATA_TYPE = /^(DEC|NUM|INT|BIGINT|SMALLINT|TINYINT|DOUBLE|FLOAT|REAL)/iu;
export const METRIC_ID_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]{0,31}$/u;
export const DEPARTMENT_COLUMN = "DEPT_ID";

export const GRAIN_TYPE_LABELS: Record<GrainType, string> = {
  person: "一人一行",
  record: "业务明细",
  reference: "参考数据",
};

export const RELATION_KIND_LABELS: Record<RelationKind, string> = {
  inner: "内联查",
  left: "保留主侧记录",
};

export const CARDINALITY_LABELS: Record<RelationCardinality, { short: string; label: string; hint: string }> = {
  "one-to-one": { short: "1 : 1", label: "一对一", hint: "两侧记录一一对应，不放大行数" },
  "many-to-one": { short: "N : 1", label: "多对一", hint: "主侧多条对应关联侧一条，安全汇总主侧" },
  "one-to-many": { short: "1 : N", label: "一对多", hint: "主侧一条对应关联侧多条，人数统计需去重" },
  "many-to-many": { short: "N : M", label: "多对多", hint: "两侧均可能放大行数，聚合将触发防重复检查" },
};

export const METRIC_OP_LABELS: Record<MetricOp, { label: string; sql: string; numericOnly?: boolean }> = {
  countDistinct: { label: "去重计数", sql: "COUNT DISTINCT" },
  count: { label: "计数", sql: "COUNT" },
  sum: { label: "求和", sql: "SUM", numericOnly: true },
  avg: { label: "平均", sql: "AVG", numericOnly: true },
  min: { label: "最小", sql: "MIN" },
  max: { label: "最大", sql: "MAX" },
};
