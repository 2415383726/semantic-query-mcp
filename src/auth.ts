import { createHash, timingSafeEqual } from "node:crypto";
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { RequestHandler } from "express";
import { introspectEmployeeId } from "./introspection.js";

export function employeeIdFromHeader(value: unknown): string | undefined {
  const employeeId = typeof value === "string" ? value.trim() : "";
  return /^[A-Za-z0-9._@-]{1,64}$/u.test(employeeId) ? employeeId : undefined;
}

function keyDigest(key: string): Buffer {
  return createHash("sha256").update(key).digest();
}

function employeeAuthInfo(clientId: "api-key" | "introspect", token: string, employeeId: string): AuthInfo {
  return { clientId, token, scopes: [], extra: { employeeId } };
}

export function authenticatedEmployeeId(authInfo?: AuthInfo): string | undefined {
  const employeeId = authInfo?.extra?.employeeId;
  return typeof employeeId === "string" ? employeeId : undefined;
}

export function createAuthentication(options: {
  apiKeys: readonly string[];
  publicAppUris: readonly string[];
  introspectUrl?: URL;
  mode?: "mcp" | "download";
}): RequestHandler {
  const { apiKeys, publicAppUris, introspectUrl, mode = "mcp" } = options;
  const keyDigests = apiKeys.filter((key) => key.trim() !== "").map(keyDigest);

  return async (request, response, next) => {
    const apiKey = request.headers["x-api-key"];
    if (apiKey !== undefined) {
      const employeeId = employeeIdFromHeader(request.headers["x-employee-id"]);
      if (typeof apiKey === "string" && employeeId !== undefined) {
        const candidate = keyDigest(apiKey);
        let matched = false;
        for (const expected of keyDigests) {
          if (timingSafeEqual(candidate, expected)) matched = true;
        }
        if (matched) {
          request.auth = employeeAuthInfo("api-key", apiKey, employeeId);
          next();
          return;
        }
      }
      response.status(401).json({ error: "invalid_token", error_description: "Invalid API Key or employee ID" });
      return;
    }

    const body = request.body as {
      method?: unknown;
      params?: {
        uri?: unknown;
        arguments?: { __forwardHeaders?: Record<string, unknown> };
      };
    } | undefined;
    const method = body?.method;
    if (mode === "mcp" && (
      request.method === "GET" ||
      request.method === "DELETE" ||
      method === "initialize" ||
      method === "server/discover" ||
      method === "tools/list" ||
      method === "ping" ||
      (typeof method === "string" && method.startsWith("notifications/")) ||
      (method === "resources/read" && typeof body?.params?.uri === "string" && publicAppUris.includes(body.params.uri))
    )) {
      next();
      return;
    }

    if (introspectUrl !== undefined && (mode === "download" || method === "tools/call")) {
      const tokenHeader = request.headers.token;
      const forwarded = body?.params?.arguments?.__forwardHeaders;
      const authorization = mode === "download"
        ? request.headers.authorization
        : forwarded?.Authorization ?? forwarded?.authorization;
      const forwardedToken = typeof authorization === "string"
        ? /^Bearer\s+(\S+)$/iu.exec(authorization.trim())?.[1]
        : undefined;
      const token = typeof tokenHeader === "string" && tokenHeader.trim()
        ? tokenHeader.trim()
        : forwardedToken;
      if (token !== undefined) {
        const employeeId = await introspectEmployeeId(introspectUrl, token);
        if (employeeId !== undefined) {
          request.auth = employeeAuthInfo("introspect", token, employeeId);
          next();
          return;
        }
        response.status(401).json({ error: "invalid_token", error_description: "Invalid gateway token" });
        return;
      }
    }

    response.status(401).json({ error: "invalid_token", error_description: "Authentication required" });
  };
}
