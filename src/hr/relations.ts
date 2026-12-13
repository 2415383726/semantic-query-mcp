export interface PublishedRelation {
  id: string;
  label: string;
  fromDataset: string;
  fromField: string;
  toDataset: string;
  toField: string;
  extraKeys?: { fromField: string; toField: string }[];
  kind: "inner" | "left";
  cardinality: "one-to-one" | "many-to-one" | "one-to-many" | "many-to-many";
}

export interface PublishedMetric {
  id: string;
  datasetId: string;
  field: string;
  label: string;
  description: string;
  condition?: { field: string; value: string | number };
  op: "count" | "countDistinct" | "sum" | "avg" | "min" | "max";
}

export function relationKeys(relation: PublishedRelation) {
  return [{ fromField: relation.fromField, toField: relation.toField }, ...(relation.extraKeys ?? [])];
}

// Reversing an outer join would change which records are retained.
export function orient(relation: PublishedRelation, reverse?: boolean): PublishedRelation | undefined {
  if (!reverse) return relation;
  if (relation.kind !== "inner") return;
  return {
    ...relation,
    fromDataset: relation.toDataset,
    toDataset: relation.fromDataset,
    fromField: relation.toField,
    toField: relation.fromField,
    extraKeys: relation.extraKeys?.map(({ fromField, toField }) => ({ fromField: toField, toField: fromField })),
    cardinality:
      relation.cardinality === "one-to-many"
        ? "many-to-one"
        : relation.cardinality === "many-to-one"
          ? "one-to-many"
          : relation.cardinality,
  };
}

export function joinPaths(relations: PublishedRelation[], from: string, to: string) {
  const edges = new Map<string, { target: string; relation: string; reverse?: boolean }[]>();
  for (const relation of relations) {
    for (const reverse of [false, true]) {
      const edge = orient(relation, reverse);
      if (!edge) continue;
      const list = edges.get(edge.fromDataset) ?? [];
      list.push({ target: edge.toDataset, relation: edge.id, ...(reverse ? { reverse } : {}) });
      edges.set(edge.fromDataset, list);
    }
  }
  type Step = { relation: string; reverse?: boolean };
  const paths: Step[][] = [];
  const queue = [{ seen: [from], steps: [] as Step[] }];
  let budget = 5000;
  for (const { seen, steps } of queue) {
    for (const { target, ...step } of edges.get(seen.at(-1)!) ?? []) {
      if (--budget < 0) return { paths, truncated: true };
      if (seen.includes(target)) continue;
      const next = [...steps, step];
      if (target === to) {
        if (paths.length === 5) return { paths, truncated: true };
        paths.push(next);
      } else if (next.length < 3) queue.push({ seen: [...seen, target], steps: next });
    }
  }
  return { paths, truncated: false };
}
