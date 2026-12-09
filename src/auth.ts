import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { introspectEmployeeId } from "./introspection.js";
import { TIME_APP_URI } from "./time-app.js";

export function employeeIdFromHeader(value: unknown): string | undefined {
  const employeeId = typeof value === "string" ? value.trim() : "";
  return /^[A-Za-z0-9._@-]{1,64}$/u.test(employeeId) ? employeeId : undefined;
}

function keyDigest(key: string): Buffer {
  return createHash("sha256").update(key).digest();
}

export function createAuthentication(apiKeys: readonly string[], introspectUrl?: URL): RequestHandler {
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
          request.auth = { clientId: "api-key", token: apiKey, scopes: [], extra: { employeeId } };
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
    if (
      request.method === "GET" ||
      request.method === "DELETE" ||
      method === "initialize" ||
      method === "server/discover" ||
      method === "tools/list" ||
      method === "ping" ||
      (typeof method === "string" && method.startsWith("notifications/")) ||
      (method === "resources/read" && body?.params?.uri === TIME_APP_URI)
    ) {
      next();
      return;
    }

    if (introspectUrl !== undefined && method === "tools/call") {
      const tokenHeader = request.headers.token;
      const forwarded = body?.params?.arguments?.__forwardHeaders;
      const authorization = forwarded?.Authorization ?? forwarded?.authorization;
      const forwardedToken = typeof authorization === "string"
        ? /^Bearer\s+(\S+)$/iu.exec(authorization.trim())?.[1]
        : undefined;
      const token = typeof tokenHeader === "string" && tokenHeader.trim()
        ? tokenHeader.trim()
        : forwardedToken;
      if (token !== undefined) {
        const employeeId = await introspectEmployeeId(introspectUrl, token);
        if (employeeId !== undefined) {
          request.auth = { clientId: "introspect", token, scopes: [], extra: { employeeId } };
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
