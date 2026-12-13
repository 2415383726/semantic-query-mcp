import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import type { ErrorRequestHandler } from "express";
import { z } from "zod/v4";
import { HrInputError, type HrService } from "./service.js";

export interface AdminCredentials {
  username: string;
  password: string;
}

const key = z.string().min(1).max(256);
const description = z.string().max(2000).optional();
const aliases = z.array(z.string().trim().min(1).max(128)).max(20).optional();
const publishSchema = z.object({
  aliases, personField: key.optional(), grainType: z.enum(["person", "record", "reference"]).optional(),
  name: key,
  label: z.string().max(256).optional(),
  description,
  scope: z.enum(["department", "shared"]),
  grain: z.string().max(256).optional(),
  sortFields: z.array(key),
  fields: z.array(z.object({
    name: key,
    label: z.string().max(256).optional(),
    description,
    aliases, unit: z.string().max(32).optional(), businessType: z.string().max(64).optional(),
    valueLabels: z.record(key, key).refine(v => Object.keys(v).length <= 200).optional(),
    filterValues: z.boolean().optional(),
  })).min(1),
});
const grantSchema = z.object({
  grants: z.array(z.object({ datasetId: key, fieldIds: z.array(key).min(1) })),
});
const relationSchema = z.strictObject({
  id: key, label: key,
  fromDataset: key, fromField: key, toDataset: key, toField: key,
  extraKeys: z.array(z.strictObject({fromField: key, toField: key})).max(7).optional(),
  kind: z.enum(["inner", "left"]),
  cardinality: z.enum(["one-to-one", "many-to-one", "one-to-many", "many-to-many"]),
});
const metricSchema = z.strictObject({
  id: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,31}$/u),
  datasetId: key, field: key, label: key, description: z.string().max(2000),
  condition: z.strictObject({field: key, value: z.union([z.string().min(1).max(256), z.number()])}).optional(),
  op: z.enum(["count", "countDistinct", "sum", "avg", "min", "max"]),
});
const loginSchema = z.object({ username: key, password: z.string().min(1).max(4096) });
const cookieName = "hr_admin_session";
const maxAge = 8 * 60 * 60 * 1000;

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function token(cookie: string | undefined): string | undefined {
  return cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
}

export function createAdminRouter(hr: HrService, credentials: AdminCredentials): express.Router {
  const router = express.Router();
  const sessions = new Map<string, number>();
  const usernameHash = digest(credentials.username);
  const passwordHash = digest(credentials.password);
  const directory = fileURLToPath(new URL("../../app/admin/", import.meta.url));
  router.use((_request, response, next) => {
    response.set({
      "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    next();
  });
  router.use(express.static(directory));

  router.post("/api/session", (request, response) => {
    const input = loginSchema.parse(request.body);
    const userMatches = timingSafeEqual(usernameHash, digest(input.username));
    const passwordMatches = timingSafeEqual(passwordHash, digest(input.password));
    if (!userMatches || !passwordMatches) {
      response.status(401).json({ error: "账号或密码错误。" });
      return;
    }
    const now = Date.now();
    for (const [id, deadline] of sessions) if (deadline <= now) sessions.delete(id);
    const previous = token(request.headers.cookie);
    if (previous) sessions.delete(previous);
    const session = randomBytes(32).toString("hex");
    sessions.set(session, now + maxAge);
    response.cookie(cookieName, session, { httpOnly: true, sameSite: "strict", secure: request.secure, path: "/admin", maxAge });
    response.sendStatus(204);
  });

  router.use("/api", (request, response, next) => {
    const session = token(request.headers.cookie);
    if (!session || (sessions.get(session) ?? 0) <= Date.now()) {
      response.status(401).json({ error: "请先登录。" });
      return;
    }
    next();
  });
  router.get("/api/session", (_request, response) => response.json({ username: credentials.username }));
  router.delete("/api/session", (request, response) => {
    const previous = token(request.headers.cookie);
    if (previous) sessions.delete(previous);
    response.clearCookie(cookieName, { path: "/admin", httpOnly: true, sameSite: "strict", secure: request.secure });
    response.sendStatus(204);
  });

  router.get("/api/objects", async (_request, response) => {
    response.json({ objects: await hr.listObjects() });
  });
  router.get("/api/objects/:name/columns", async (request, response) => {
    response.json({ columns: await hr.listColumns(request.params.name) });
  });
  router.get("/api/datasets", (_request, response) => {
    response.json({ datasets: hr.catalog.datasets() });
  });
  router.put("/api/datasets", async (request, response) => {
    const model = publishSchema.parse(request.body);
    response.json({ dataset: await hr.publish(model) });
  });
  router.delete("/api/datasets/:id", (request, response) => {
    hr.removeDataset(request.params.id);
    response.sendStatus(204);
  });
  router.get("/api/roles", async (_request, response) => {
    response.json({ roles: await hr.listRoles() });
  });
  router.get("/api/roles/:id/grants", (request, response) => {
    response.json({ grants: hr.catalog.grants(request.params.id) });
  });
  router.put("/api/roles/:id/grants", async (request, response) => {
    const input = grantSchema.parse(request.body);
    await hr.grant(request.params.id, input.grants);
    response.sendStatus(204);
  });

  router.get("/api/relationships", (_request, response) => {
    response.json({ relations: hr.catalog.relations(), metrics: hr.catalog.metrics() });
  });
  router.put("/api/relationships", (request, response) => {
    hr.publishRelation(relationSchema.parse(request.body));
    response.sendStatus(204);
  });
  router.delete("/api/relationships/:id", (request, response) => {
    hr.removeRelation(request.params.id);
    response.sendStatus(204);
  });
  router.put("/api/metrics", (request, response) => {
    hr.publishMetric(metricSchema.parse(request.body));
    response.sendStatus(204);
  });
  router.delete("/api/metrics/:dataset/:id", (request, response) => {
    hr.removeMetric(request.params.dataset, request.params.id);
    response.sendStatus(204);
  });

  const handleError: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
    if (error instanceof z.ZodError) response.status(400).json({ error: "配置内容不符合要求。" });
    else if (error instanceof HrInputError) response.status(400).json({ error: error.message });
    else response.status(500).json({ error: "操作未完成，请检查数据库连接和权限。" });
  };
  router.use(handleError);
  return router;
}
