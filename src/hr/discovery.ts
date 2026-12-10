import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod/v4";
import type { HrService } from "./service.js";
import { toolFailure } from "./tool-response.js";

export function registerDiscoveryTools(server: McpServer, hr: HrService, employeeId?: string): void {
  server.registerTool("hr_list_datasets", {
    title: "列出可查询的 HR 对象",
    description: "返回当前工号可访问的发布对象和简述。使用 hr_describe_dataset 查看所选对象的字段。",
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    if (!employeeId) return toolFailure("需要已认证的工号。");
    try {
      const { datasets } = await hr.access(employeeId);
      const available = datasets.map(({ id, label, description }) => ({ id, label, description }));
      return {
        content: [{ type: "text", text: JSON.stringify(available) }],
        structuredContent: { datasets: available },
      };
    } catch {
      return toolFailure("暂时无法读取 HR 发布目录。");
    }
  });

  server.registerTool("hr_describe_dataset", {
    title: "查看 HR 对象详情",
    description: "返回指定发布对象的授权字段、类型、说明、行粒度、联查关系和统计指标。联查对象的字段可直接用字段标识；当多个对象存在同名字段时用 对象标识.字段标识。",
    inputSchema: z.object({ datasetId: z.string().min(1).max(256) }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ datasetId }) => {
    if (!employeeId) return toolFailure("需要已认证的工号。");
    try {
      const { datasets, relations } = await hr.access(employeeId);
      const dataset = datasets.find(({ id }) => id === datasetId);
      if (!dataset) return toolFailure("该发布对象不可访问。");
      const output = {
        id: dataset.id,
        label: dataset.label,
        description: dataset.description,
        grain: dataset.grain,
        relations: relations?.filter(({ fromDataset }) => fromDataset === dataset.id) ?? [],
        metrics: dataset.metrics ?? [],
        fields: dataset.fields.map(({ id, label, description, dataType, filterValues }) => ({
          id, label, description, dataType, filterValues,
        })),
      };
      return {
        content: [{ type: "text", text: JSON.stringify(output) }],
        structuredContent: { dataset: output },
      };
    } catch {
      return toolFailure("暂时无法读取 HR 发布目录。");
    }
  });
}
