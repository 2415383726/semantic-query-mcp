import type { McpServer } from "@modelcontextprotocol/server";
import type { RequestHandler } from "express";
import { z } from "zod/v4";
import { ExportAccessError } from "./export-service.js";
import type { ExportService, ExportStatus } from "./export-service.js";
import { setTimeout as delay } from "node:timers/promises";
import type { QueryService } from "./query-service.js";
import { intentSchema } from "./query-schema.js";
import { normalizeExport } from "./query-normalize.js";
import { failureFor, invalidInput, toolFailure, toolInput } from "./tool-response.js";

type ExportTools = Pick<ExportService<never>, "enqueue" | "status" | "downloadPath">;
const exportIdSchema = z.uuid();

function toolStatus(status: ExportStatus) {
  const waiting = status.status === "queued" || status.status === "running";
  const text =
    status.status === "completed"
      ? `已导出 ${status.rows} 行。下载链接 ${status.downloadUrl} 在 ${status.expiresAt} 前有效，持有者可下载，请勿转发。`
      : status.status === "failed"
        ? status.message
        : `任务 ${status.exportId} 正在${status.status === "queued" ? "排队" : "生成"}，请在 2 秒后查询状态。`;
  return {
    content: [{ type: "text" as const, text }],
    structuredContent: waiting ? { ...status, retryAfterSeconds: 2 } : status,
  };
}

const exportInput = z
  .strictObject({
    queryRef: z.uuid().optional(),
    intent: intentSchema.optional(),
    waitSeconds: z.number().int().min(0).max(5).optional(),
    requestId: z.string().min(1).max(128).optional(),
  })
  .refine((x) => Boolean(x.queryRef) !== Boolean(x.intent), "queryRef 和 intent 二选一。");

export function registerExportTools(
  server: McpServer,
  exports: ExportTools,
  employeeId?: string,
  queries?: QueryService,
): void {
  server.registerTool(
    "hr_export_query",
    {
      title: "导出查询结果为 Excel",
      description: "按 queryRef 或 intent 导出完整 Excel。重试沿用 requestId，最多等待 5 秒。",
      inputSchema: toolInput(exportInput, normalizeExport),
    },
    async (input) => {
      if (!employeeId) return toolFailure("需要已认证的工号。");
      if (!input.success) return invalidInput(input.error, "hr_export_query");
      let { queryRef, intent, waitSeconds = 0, requestId } = input.data;
      try {
        if (intent && queries) queryRef = (await queries.execute(employeeId, { intent, validateOnly: true })).queryRef;
        if (!queryRef) return toolFailure("请提供查询引用。");
        let status = exports.enqueue(employeeId, queryRef, requestId);
        const deadline = Date.now() + waitSeconds * 1000;
        if (requestId) status = await exports.status(employeeId, status.exportId);
        while ((status.status === "queued" || status.status === "running") && Date.now() < deadline) {
          await delay(Math.min(150, deadline - Date.now()));
          status = await exports.status(employeeId, status.exportId);
        }
        return toolStatus(status);
      } catch (error) {
        return error instanceof ExportAccessError
          ? toolFailure(error.message)
          : failureFor(error, "无法创建导出，请检查查询引用或已有任务状态。");
      }
    },
  );

  server.registerTool(
    "hr_get_export_status",
    {
      title: "查询 Excel 导出状态",
      description: "查导出状态。持有短期链接即可下载。",
      inputSchema: z.strictObject({ exportId: exportIdSchema }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ exportId }) => {
      if (!employeeId) return toolFailure("需要已认证的工号。");
      try {
        const status = await exports.status(employeeId, exportId);
        return toolStatus(status);
      } catch (error) {
        return toolFailure(error instanceof ExportAccessError ? error.message : "无法读取导出状态，请稍后重试。");
      }
    },
  );
}

export function createExportDownloadHandler(exports: ExportTools): RequestHandler {
  return async (request, response) => {
    response.setHeader("Cache-Control", "private, no-store");

    const exportId = exportIdSchema.safeParse(request.params.exportId);
    if (!exportId.success) {
      response.status(404).json({ error: "导出文件不存在。" });
      return;
    }

    try {
      const file = await exports.downloadPath(exportId.data);
      response.download(file, "HR-查询结果.xlsx", { cacheControl: false, lastModified: false }, (error) => {
        if (!error) return;
        if (response.headersSent) response.destroy(error);
        else response.status(404).json({ error: "导出文件不存在或已过期。" });
      });
    } catch (error) {
      if (error instanceof ExportAccessError) {
        response.status(error.status).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: "无法下载文件，请稍后重试。" });
    }
  };
}
