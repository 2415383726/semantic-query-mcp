import type { McpServer } from "@modelcontextprotocol/server";
import type { RequestHandler } from "express";
import { z } from "zod/v4";
import { authenticatedEmployeeId } from "../auth.js";
import { ExportAccessError } from "./export-service.js";
import type { ExportService, ExportStatus } from "./export-service.js";

type ExportTools = Pick<ExportService<never>, "enqueue" | "status" | "downloadPath">;
const exportIdSchema = z.uuid();

function toolError(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

function toolStatus(status: ExportStatus, text: string) {
  return { content: [{ type: "text" as const, text }], structuredContent: status };
}

export function registerExportTools(server: McpServer, exports: ExportTools, employeeId?: string): void {
  server.registerTool(
    "hr_export_query",
    {
      title: "导出查询结果为 Excel",
      description: "用 hr_query 返回的查询引用创建后台任务，导出完整授权结果。要只导出，可以先用 validateOnly 取得引用。",
      inputSchema: z.object({ queryRef: z.uuid() }),
    },
    async ({ queryRef }) => {
      if (!employeeId) return toolError("需要已认证的工号。");
      try {
        return toolStatus(exports.enqueue(employeeId, queryRef), "Excel 导出任务已排队。");
      } catch {
        return toolError("查询引用不存在、已过期或不属于当前工号，请重新查询。");
      }
    },
  );

  server.registerTool(
    "hr_get_export_status",
    {
      title: "查询 Excel 导出状态",
      description: "按导出 ID 查看状态。完成后使用 downloadUrl，并按当前工号携带有效 API Key 或网关令牌下载。",
      inputSchema: z.object({ exportId: exportIdSchema }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ exportId }) => {
      if (!employeeId) return toolError("需要已认证的工号。");
      try {
        const status = await exports.status(employeeId, exportId);
        const text = {
          queued: "Excel 导出正在排队。",
          running: "正在生成 Excel。",
          completed: "Excel 已生成，可使用当前工号的凭证下载。",
          failed: "Excel 导出失败。",
        }[status.status];
        return toolStatus(status, status.status === "failed" ? status.message : text);
      } catch (error) {
        return toolError(error instanceof ExportAccessError ? error.message : "无法读取导出状态，请稍后重试。");
      }
    },
  );
}

export function createExportDownloadHandler(exports: ExportTools): RequestHandler {
  return async (request, response) => {
    response.setHeader("Cache-Control", "private, no-store");
    const employeeId = authenticatedEmployeeId(request.auth);
    if (!employeeId) {
      response.status(401).json({ error: "需要已认证的工号。" });
      return;
    }

    const exportId = exportIdSchema.safeParse(request.params.exportId);
    if (!exportId.success) {
      response.status(404).json({ error: "导出文件不存在。" });
      return;
    }

    try {
      const file = await exports.downloadPath(employeeId, exportId.data);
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
