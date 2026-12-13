import type {
  DatabaseColumn,
  DatabaseObject,
  PublicationPayload,
  PublishedDataset,
  PublishedMetric,
  PublishedRelation,
  RoleGrant,
  RoleSummary,
} from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

let onUnauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorizedHandler = handler;
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; suppressUnauthorized?: boolean } = {},
): Promise<T> {
  const { method = "GET", body, suppressUnauthorized = false } = options;
  const response = await fetch(`/admin/api${path}`, {
    method,
    credentials: "same-origin",
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });

  if (response.status === 204) {
    return undefined as T;
  }

  let payload: { error?: string } & Record<string, unknown> = {};
  try {
    payload = (await response.json()) as { error?: string } & Record<string, unknown>;
  } catch {
    // Non-JSON error response
  }

  if (!response.ok) {
    if (response.status === 401 && !suppressUnauthorized) {
      onUnauthorizedHandler?.();
    }
    throw new ApiError(payload.error ?? `请求失败 (${response.status})`, response.status);
  }

  return payload as T;
}

export const api = {
  getSession() {
    return request<{ username: string }>("/session", { suppressUnauthorized: true });
  },
  login(username: string, password: string) {
    return request<void>("/session", {
      method: "POST",
      body: { username, password },
      suppressUnauthorized: true,
    });
  },
  logout() {
    return request<void>("/session", { method: "DELETE", suppressUnauthorized: true });
  },
  async listObjects(): Promise<DatabaseObject[]> {
    const { objects } = await request<{ objects: DatabaseObject[] }>("/objects");
    return objects;
  },
  async listColumns(name: string): Promise<DatabaseColumn[]> {
    const { columns } = await request<{ columns: DatabaseColumn[] }>(
      `/objects/${encodeURIComponent(name)}/columns`,
    );
    return columns;
  },
  async listDatasets(): Promise<PublishedDataset[]> {
    const { datasets } = await request<{ datasets: PublishedDataset[] }>("/datasets");
    return datasets;
  },
  async publishDataset(payload: PublicationPayload): Promise<PublishedDataset> {
    const { dataset } = await request<{ dataset: PublishedDataset }>("/datasets", {
      method: "PUT",
      body: payload,
    });
    return dataset;
  },
  removeDataset(id: string): Promise<void> {
    return request<void>(`/datasets/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  async listRoles(): Promise<RoleSummary[]> {
    const { roles } = await request<{ roles: RoleSummary[] }>("/roles");
    return roles;
  },
  async getRoleGrants(roleId: string): Promise<RoleGrant[]> {
    const { grants } = await request<{ grants: RoleGrant[] }>(
      `/roles/${encodeURIComponent(roleId)}/grants`,
    );
    return grants;
  },
  saveRoleGrants(roleId: string, grants: RoleGrant[]): Promise<void> {
    return request<void>(`/roles/${encodeURIComponent(roleId)}/grants`, {
      method: "PUT",
      body: { grants },
    });
  },
  listRelationships(): Promise<{ relations: PublishedRelation[]; metrics: PublishedMetric[] }> {
    return request<{ relations: PublishedRelation[]; metrics: PublishedMetric[] }>("/relationships");
  },
  saveRelation(relation: PublishedRelation): Promise<void> {
    return request<void>("/relationships", { method: "PUT", body: relation });
  },
  removeRelation(id: string): Promise<void> {
    return request<void>(`/relationships/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  saveMetric(metric: PublishedMetric): Promise<void> {
    return request<void>("/metrics", { method: "PUT", body: metric });
  },
  removeMetric(datasetId: string, id: string): Promise<void> {
    return request<void>(`/metrics/${encodeURIComponent(datasetId)}/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },
};
