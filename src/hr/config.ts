import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import type { AdminCredentials } from "./admin.js";
import { Catalog } from "./catalog.js";
import { connectDameng } from "./database.js";
import { parseExportBaseUrl } from "./export-service.js";
import { HrService } from "./service.js";

const required = [
  "DM_HOST", "DM_USER", "DM_PASSWORD", "DM_BUSINESS_SCHEMA", "HR_ADMIN_USER", "HR_ADMIN_PASSWORD", "HR_PUBLIC_BASE_URL",
] as const;

export interface ExportFileConfiguration {
  stateDir: string;
  publicBaseUrl: string;
}

export async function configureHr(environment: NodeJS.ProcessEnv): Promise<{
  hr?: HrService;
  admin?: AdminCredentials;
  exportFiles?: ExportFileConfiguration;
}> {
  if (![...required, "DM_PORT", "DM_PERMISSION_SCHEMA"].some((key) => environment[key] !== undefined)) return {};
  for (const key of required) {
    if (!environment[key]?.trim()) throw new Error(`Missing ${key} for HR data access`);
  }
  const port = Number(environment.DM_PORT ?? "5236");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid DM_PORT");
  const businessSchema = environment.DM_BUSINESS_SCHEMA!.trim();
  const permissionSchema = environment.DM_PERMISSION_SCHEMA?.trim() || businessSchema;
  const stateDirectory = resolve(environment.HR_STATE_DIR ?? "./data");
  const publicBaseUrl = parseExportBaseUrl(environment.HR_PUBLIC_BASE_URL!.trim()).href;
  await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
  const database = await connectDameng({
    host: environment.DM_HOST!.trim(),
    port,
    user: environment.DM_USER!.trim(),
    password: environment.DM_PASSWORD!,
  });
  try {
    await database.query("SELECT 1 FROM DUAL");
    const catalog = new Catalog(resolve(stateDirectory, "catalog.sqlite"));
    return {
      hr: new HrService(database, catalog, businessSchema, permissionSchema),
      admin: { username: environment.HR_ADMIN_USER!.trim(), password: environment.HR_ADMIN_PASSWORD! },
      exportFiles: { stateDir: stateDirectory, publicBaseUrl },
    };
  } catch (error) {
    await database.close?.();
    throw error;
  }
}
