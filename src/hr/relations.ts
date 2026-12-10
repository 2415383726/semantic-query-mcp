export interface PublishedRelation {
  id: string;
  label: string;
  fromDataset: string;
  fromField: string;
  toDataset: string;
  toField: string;
  kind: "inner" | "left";
  cardinality: "one-to-one" | "many-to-one" | "one-to-many" | "many-to-many";
}

export interface PublishedMetric {
  id: string;
  datasetId: string;
  field: string;
  label: string;
  description: string;
  op: "count" | "countDistinct" | "sum" | "avg" | "min" | "max";
}
