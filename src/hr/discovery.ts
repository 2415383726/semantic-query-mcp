import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod/v4";
import type { PublishedDataset } from "./catalog.js";
import { joinPaths } from "./relations.js";
import type { HrService } from "./service.js";
import { toolFailure } from "./tool-response.js";

export function examples(dataset: PublishedDataset) {
  const fields = dataset.fields.slice(0, 3).map((f) => f.id);
  const metric = dataset.metrics?.[0]?.id;
  const aggregations = metric
    ? [{ metric }]
    : dataset.personField
      ? [{ op: "countDistinct", field: dataset.personField, as: "people" }]
      : [{ op: "count", as: "records" }];
  return {
    detail: { query: { dataset: dataset.id, fields } },
    statistics: { query: { dataset: dataset.id, aggregations } },
  };
}

function searchCatalog(datasets: PublishedDataset[], search: string) {
  const words = search
    .toLowerCase()
    .split(/[\s、,，]+/u)
    .filter(Boolean);
  return datasets
    .flatMap((dataset) => {
      const entries = [
        { kind: "dataset", entry: dataset },
        ...dataset.fields.map((entry) => ({ kind: "field", entry })),
        ...(dataset.metrics ?? []).map((entry) => ({ kind: "metric", entry })),
      ];
      return entries.flatMap(({ kind, entry }) => {
        const names = [entry.id, entry.label, ...("aliases" in entry ? (entry.aliases ?? []) : [])].map((s) =>
          s.toLowerCase(),
        );
        const text = [...names, entry.description.toLowerCase()].join(" ");
        const matched = words.filter((word) => text.includes(word));
        if (!matched.length) return [];
        const score = matched.length + (names.includes(search.toLowerCase()) ? 100 : 0);
        return [
          {
            score,
            kind,
            matched,
            dataset: dataset.id,
            datasetLabel: dataset.label,
            id: entry.id,
            label: entry.label,
            description: entry.description.slice(0, 120),
            example:
              kind === "metric" ? { query: { dataset: dataset.id, aggregations: [{ metric: entry.id }] } } : undefined,
          },
        ];
      });
    })
    .sort((a, b) => b.score - a.score);
}

const identifier = z.string().min(1).max(256);
export function registerDiscoveryTools(server: McpServer, hr: HrService, employeeId?: string): void {
  server.registerTool(
    "hr_list_datasets",
    {
      title: "查找 HR 对象",
      description: "列出可查对象，或按关键词搜索对象、字段和指标。",
      inputSchema: z.strictObject({
        search: z.string().trim().min(1).max(100).optional(),
        offset: z.number().int().nonnegative().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ search, offset = 0, limit }) => {
      if (!employeeId) return toolFailure("需要已认证的工号。");
      try {
        const { datasets } = await hr.access(employeeId);
        const list = search
          ? searchCatalog(datasets, search)
          : datasets.map(({ id, label, description }) => ({ id, label, description }));
        const end = offset + (limit ?? (search ? 5 : 20));
        const page = list.slice(offset, end);
        const result = {
          [search ? "matches" : "datasets"]: page,
          ...(search || limit || offset || end < list.length
            ? { truncated: end < list.length, nextOffset: end < list.length ? end : undefined }
            : {}),
        };
        return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
      } catch {
        return toolFailure("暂时无法读取 HR 发布目录。");
      }
    },
  );

  server.registerTool(
    "hr_describe_dataset",
    {
      title: "查看 HR 对象详情",
      description: "看字段、指标、行粒度与示例。传入 joinTo 获取可用于 query.joins 的授权路径。",
      inputSchema: z.strictObject({ datasetId: identifier, joinTo: identifier.optional() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ datasetId, joinTo }) => {
      if (!employeeId) return toolFailure("需要已认证的工号。");
      try {
        const { datasets, relations = [] } = await hr.access(employeeId);
        const dataset = datasets.find(({ id }) => id === datasetId);
        if (!dataset || (joinTo && !datasets.some((d) => d.id === joinTo))) return toolFailure("该发布对象不可访问。");
        const output = {
          id: dataset.id,
          label: dataset.label,
          aliases: dataset.aliases,
          description: dataset.description,
          grain: dataset.grain,
          grainType: dataset.grainType,
          personField: dataset.personField,
          relations: relations.filter(
            (r) => r.fromDataset === dataset.id || (r.kind === "inner" && r.toDataset === dataset.id),
          ),
          joinPlan: joinTo ? joinPaths(relations, datasetId, joinTo) : undefined,
          examples: examples(dataset),
          metrics: dataset.metrics ?? [],
          fields: dataset.fields.map(
            ({ id, label, description, dataType, filterValues, aliases, unit, businessType }) => ({
              id,
              label,
              description,
              dataType,
              filterValues,
              aliases,
              unit,
              businessType,
            }),
          ),
        };
        return { content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: { dataset: output } };
      } catch {
        return toolFailure("暂时无法读取 HR 发布目录。");
      }
    },
  );
}
