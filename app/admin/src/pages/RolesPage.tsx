import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Globe,
  KeyRound,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { api } from "../api";
import type { ConfirmOptions } from "../components/ConfirmModal";
import type { ToastTone } from "../components/Toast";
import type { PublishedDataset, RoleGrant, RoleSummary } from "../types";

interface RolesPageProps {
  roles: RoleSummary[];
  datasets: PublishedDataset[];
  onDirtyChange: (dirty: boolean) => void;
  onConfirm: (options: ConfirmOptions) => Promise<boolean>;
  onNotify: (message: string, tone?: ToastTone) => void;
}

interface GrantSelection {
  enabled: boolean;
  fieldIds: string[];
}

type GrantDraftMap = Record<string, GrantSelection>;

function buildGrantDraft(
  departmentDatasets: PublishedDataset[],
  grants: RoleGrant[],
): GrantDraftMap {
  const byDataset = new Map(grants.map((g) => [g.datasetId, new Set(g.fieldIds)]));
  const next: GrantDraftMap = {};
  for (const dataset of departmentDatasets) {
    const existing = byDataset.get(dataset.id);
    const validIds = existing
      ? dataset.fields.filter((f) => existing.has(f.id)).map((f) => f.id)
      : [];
    const enabled = validIds.length > 0;
    next[dataset.id] = {
      enabled,
      fieldIds: enabled ? validIds : dataset.fields.map((f) => f.id),
    };
  }
  return next;
}

export function RolesPage({
  roles,
  datasets,
  onDirtyChange,
  onConfirm,
  onNotify,
}: RolesPageProps) {
  const [roleSearch, setRoleSearch] = useState("");
  const [selectedRoleId, setSelectedRoleId] = useState("");
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const [loadingGrants, setLoadingGrants] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<GrantDraftMap>({});
  const [baseline, setBaseline] = useState<GrantDraftMap>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [datasetSearch, setDatasetSearch] = useState("");
  const [grantFilter, setGrantFilter] = useState<"all" | "granted" | "ungranted">("all");

  const departmentDatasets = useMemo(
    () => datasets.filter((d) => d.scope === "department"),
    [datasets],
  );
  const sharedDatasets = useMemo(
    () => datasets.filter((d) => d.scope === "shared"),
    [datasets],
  );

  const selectedRole = useMemo(
    () => roles.find((r) => r.id === selectedRoleId),
    [roles, selectedRoleId],
  );

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(baseline),
    [draft, baseline],
  );

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (!selectedRoleId && roles.length > 0) {
      setSelectedRoleId(roles[0]!.id);
    } else if (selectedRoleId && !roles.some((r) => r.id === selectedRoleId)) {
      setSelectedRoleId(roles[0]?.id ?? "");
    }
  }, [roles, selectedRoleId]);

  useEffect(() => {
    if (!selectedRoleId) {
      setDraft({});
      setBaseline({});
      return;
    }
    let cancelled = false;
    setLoadingGrants(true);
    setDatasetSearch("");
    setGrantFilter("all");

    api
      .getRoleGrants(selectedRoleId)
      .then((grants) => {
        if (cancelled) return;
        const initial = buildGrantDraft(departmentDatasets, grants);
        setDraft(initial);
        setBaseline(initial);
        const defaultExpanded: Record<string, boolean> = {};
        for (const dataset of departmentDatasets) {
          defaultExpanded[dataset.id] = Boolean(initial[dataset.id]?.enabled);
        }
        setExpanded(defaultExpanded);
      })
      .catch((error) => {
        if (cancelled) return;
        onNotify(error instanceof Error ? error.message : "读取角色授权失败。", "error");
      })
      .finally(() => {
        if (!cancelled) setLoadingGrants(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedRoleId, departmentDatasets, onNotify]);

  async function selectRole(id: string) {
    if (id === selectedRoleId) {
      setMobileDetailOpen(true);
      return;
    }
    if (isDirty) {
      const proceed = await onConfirm({
        title: "放弃未保存的授权修改？",
        description: `角色「${selectedRole?.name ?? selectedRoleId}」有未保存的授权变更，切换角色将丢失这些修改。`,
        confirmLabel: "放弃并切换",
        tone: "warning",
      });
      if (!proceed) return;
    }
    setSelectedRoleId(id);
    setMobileDetailOpen(true);
  }

  const filteredRoles = useMemo(() => {
    const term = roleSearch.trim().toLowerCase();
    if (!term) return roles;
    return roles.filter(
      (r) => r.name.toLowerCase().includes(term) || r.id.toLowerCase().includes(term),
    );
  }, [roles, roleSearch]);

  const summary = useMemo(() => {
    let grantedDatasets = 0;
    let grantedFields = 0;
    let emptyEnabledCount = 0;
    for (const dataset of departmentDatasets) {
      const entry = draft[dataset.id];
      if (!entry?.enabled) continue;
      grantedDatasets++;
      grantedFields += entry.fieldIds.length;
      if (entry.fieldIds.length === 0) emptyEnabledCount++;
    }
    return { grantedDatasets, grantedFields, emptyEnabledCount };
  }, [departmentDatasets, draft]);

  const filteredDatasets = useMemo(() => {
    const term = datasetSearch.trim().toLowerCase();
    return departmentDatasets.filter((dataset) => {
      const enabled = Boolean(draft[dataset.id]?.enabled);
      if (grantFilter === "granted" && !enabled) return false;
      if (grantFilter === "ungranted" && enabled) return false;
      if (!term) return true;
      return (
        dataset.label.toLowerCase().includes(term) ||
        dataset.id.toLowerCase().includes(term) ||
        dataset.fields.some(
          (f) => f.label.toLowerCase().includes(term) || f.name.toLowerCase().includes(term),
        )
      );
    });
  }, [departmentDatasets, draft, datasetSearch, grantFilter]);

  function toggleDataset(dataset: PublishedDataset) {
    setDraft((prev) => {
      const current = prev[dataset.id] ?? {
        enabled: false,
        fieldIds: dataset.fields.map((f) => f.id),
      };
      const nextEnabled = !current.enabled;
      const nextFields =
        nextEnabled && current.fieldIds.length === 0
          ? dataset.fields.map((f) => f.id)
          : current.fieldIds;
      return {
        ...prev,
        [dataset.id]: { enabled: nextEnabled, fieldIds: nextFields },
      };
    });
    setExpanded((prev) => ({
      ...prev,
      [dataset.id]: !draft[dataset.id]?.enabled,
    }));
  }

  function toggleField(datasetId: string, fieldId: string) {
    setDraft((prev) => {
      const current = prev[datasetId];
      if (!current) return prev;
      const exists = current.fieldIds.includes(fieldId);
      const nextFieldIds = exists
        ? current.fieldIds.filter((id) => id !== fieldId)
        : [...current.fieldIds, fieldId];
      return {
        ...prev,
        [datasetId]: { ...current, fieldIds: nextFieldIds },
      };
    });
  }

  function setDatasetFields(dataset: PublishedDataset, mode: "all" | "none" | "invert") {
    setDraft((prev) => {
      const current = prev[dataset.id];
      if (!current) return prev;
      let nextFieldIds: string[];
      if (mode === "all") {
        nextFieldIds = dataset.fields.map((f) => f.id);
      } else if (mode === "none") {
        nextFieldIds = [];
      } else {
        const selected = new Set(current.fieldIds);
        nextFieldIds = dataset.fields.filter((f) => !selected.has(f.id)).map((f) => f.id);
      }
      return {
        ...prev,
        [dataset.id]: { ...current, fieldIds: nextFieldIds },
      };
    });
  }

  async function handleSave() {
    if (!selectedRoleId) return;
    if (summary.emptyEnabledCount > 0) {
      onNotify("已开启的对象至少需要勾选 1 个字段，或关闭该对象授权。", "error");
      return;
    }

    const grants: RoleGrant[] = departmentDatasets
      .filter((dataset) => draft[dataset.id]?.enabled)
      .map((dataset) => ({
        datasetId: dataset.id,
        fieldIds: draft[dataset.id]!.fieldIds,
      }));

    setSaving(true);
    try {
      await api.saveRoleGrants(selectedRoleId, grants);
      setBaseline(draft);
      onNotify(`已保存角色「${selectedRole?.name ?? selectedRoleId}」的授权配置。`, "success");
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "保存角色授权失败。", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 lg:overflow-hidden">
      {/* Left Master Pane: Roles */}
      <section
        aria-label="达梦角色列表"
        className={`${
          mobileDetailOpen ? "hidden lg:flex" : "flex"
        } flex-col w-full lg:w-68 xl:w-72 shrink-0 bg-surface border-r border-line min-h-0 lg:h-full`}
      >
        <div className="p-4 border-b border-line space-y-3 shrink-0">
          <div className="flex items-center justify-between">
            <h1 className="text-[1rem] font-semibold text-ink">系统角色</h1>
            <span className="text-[0.75rem] text-ink-muted tabular-nums">{roles.length} 个</span>
          </div>
          <div className="relative">
            <Search
              className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={roleSearch}
              onChange={(event) => setRoleSearch(event.target.value)}
              placeholder="搜索角色名称或标识…"
              aria-label="搜索角色"
              className="w-full h-9 rounded-lg border border-line-strong bg-muted-surface/60 pl-9 pr-3 text-[0.8125rem] text-ink placeholder:text-ink-muted/75 focus:bg-surface focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
            />
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto surface-scroll divide-y divide-line/70">
          {filteredRoles.length === 0 ? (
            <div className="px-5 py-10 text-center text-[0.8125rem] text-ink-muted">
              {roles.length === 0
                ? "未读取到角色，请检查达梦视图 V_MCP_HR_EMPLOYEE_ROLE。"
                : "没有匹配的角色。"}
            </div>
          ) : (
            filteredRoles.map((role) => {
              const active = role.id === selectedRoleId;
              return (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => void selectRole(role.id)}
                  className={`w-full text-left px-4 py-3 transition-colors flex items-start gap-2.5 border-l-2 ${
                    active
                      ? "bg-brand-soft/65 border-l-brand"
                      : "border-l-transparent hover:bg-muted-surface"
                  }`}
                >
                  <ShieldCheck
                    className={`w-4 h-4 shrink-0 mt-0.5 ${active ? "text-brand" : "text-ink-muted"}`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-[0.875rem] truncate ${
                        active ? "text-brand font-semibold" : "text-ink font-medium"
                      }`}
                    >
                      {role.name}
                    </div>
                    <div className="text-[0.75rem] font-mono text-ink-muted truncate mt-0.5">
                      {role.id}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Right Detail Pane: Grants Editor */}
      <section
        aria-label="角色表列权限配置"
        className={`${
          mobileDetailOpen ? "flex" : "hidden lg:flex"
        } flex-1 min-w-0 min-h-0 flex-col bg-canvas lg:h-full lg:overflow-hidden`}
      >
        {!selectedRole ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <ShieldCheck className="w-9 h-9 text-ink-muted/50" aria-hidden="true" />
            <p className="mt-3 text-[0.9375rem] font-medium text-ink">请从左侧选择一个角色</p>
            <p className="mt-1 text-[0.8125rem] text-ink-muted">
              选择角色后可逐表、逐列配置可见范围，保存即生效。
            </p>
          </div>
        ) : (
          <>
            {/* Sticky Role Action Header */}
            <div className="bg-surface border-b border-line px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileDetailOpen(false)}
                  aria-label="返回角色列表"
                  className="lg:hidden p-1.5 -ml-1 rounded-lg text-ink-secondary hover:bg-subtle transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-[1.0625rem] font-semibold text-ink truncate">
                      {selectedRole.name}
                    </h2>
                    <span className="font-mono text-[0.75rem] text-ink-muted">
                      {selectedRole.id}
                    </span>
                    {isDirty && (
                      <span className="text-[0.75rem] font-medium px-2 py-0.5 rounded-md bg-amber-soft text-amber">
                        有未保存修改
                      </span>
                    )}
                  </div>
                  <p className="text-[0.8125rem] text-ink-muted tabular-nums mt-0.5">
                    已授权 {summary.grantedDatasets} / {departmentDatasets.length} 个业务对象 · 共{" "}
                    {summary.grantedFields} 个字段
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={!isDirty || saving}
                  onClick={() => setDraft(baseline)}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink-secondary text-[0.8125rem] font-medium hover:bg-subtle transition-colors disabled:opacity-45"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>还原</span>
                </button>
                <button
                  type="button"
                  disabled={saving || loadingGrants || summary.emptyEnabledCount > 0}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-[0.875rem] font-medium transition-colors disabled:opacity-50"
                >
                  <Save className="w-4 h-4" aria-hidden="true" />
                  <span>{saving ? "正在保存…" : "保存授权"}</span>
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 min-h-0 overflow-y-auto surface-scroll p-4 sm:p-6">
              {loadingGrants ? (
                <div className="max-w-5xl mx-auto py-16 text-center text-[0.875rem] text-ink-muted">
                  正在加载角色授权记录…
                </div>
              ) : (
                <div className="max-w-5xl mx-auto space-y-5">
                  {/* Rule Guidance Bar */}
                  <div className="rounded-xl border border-line bg-surface px-4 py-3 text-[0.8125rem] text-ink-secondary leading-relaxed">
                    初选业务对象时将默认勾选全部已发布字段，请逐列核对敏感信息。保存会替换该角色的整份授权；员工承担多个角色时，表列权限取并集，数据行继续按员工自身部门清单过滤。
                  </div>

                  {/* Filter Bar */}
                  {departmentDatasets.length > 0 && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="relative flex-1 max-w-sm">
                        <Search
                          className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          value={datasetSearch}
                          onChange={(event) => setDatasetSearch(event.target.value)}
                          placeholder="搜索业务对象或字段名…"
                          aria-label="筛选业务对象或字段"
                          className="w-full h-9 rounded-lg border border-line-strong bg-surface pl-9 pr-3 text-[0.8125rem] text-ink placeholder:text-ink-muted/75 focus:border-brand focus:outline-none transition-colors"
                        />
                      </div>

                      <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-[0.75rem] self-start">
                        {(
                          [
                            ["all", `全部 (${departmentDatasets.length})`],
                            ["granted", `已授权 (${summary.grantedDatasets})`],
                            [
                              "ungranted",
                              `未授权 (${departmentDatasets.length - summary.grantedDatasets})`,
                            ],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setGrantFilter(key)}
                            className={`px-2.5 py-1.5 rounded-md font-medium tabular-nums transition-colors ${
                              grantFilter === key
                                ? "bg-brand-soft text-brand"
                                : "text-ink-muted hover:text-ink"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Department Datasets List */}
                  {departmentDatasets.length === 0 ? (
                    <div className="rounded-xl border border-line bg-surface px-6 py-12 text-center">
                      <p className="text-[0.9375rem] font-medium text-ink">
                        暂无可按角色授权的发布对象
                      </p>
                      <p className="mt-1 text-[0.8125rem] text-ink-muted">
                        请先在“发布对象”中发布数据范围为“按部门授权”的业务表或视图。
                      </p>
                    </div>
                  ) : filteredDatasets.length === 0 ? (
                    <div className="rounded-xl border border-line bg-surface px-6 py-10 text-center text-[0.8125rem] text-ink-muted">
                      没有匹配的业务对象或字段。
                    </div>
                  ) : (
                    <div className="rounded-xl border border-line bg-surface divide-y divide-line overflow-hidden">
                      {filteredDatasets.map((dataset) => {
                        const entry = draft[dataset.id] ?? {
                          enabled: false,
                          fieldIds: dataset.fields.map((f) => f.id),
                        };
                        const isOpen = Boolean(expanded[dataset.id]);
                        const selectedSet = new Set(entry.fieldIds);
                        const sortSet = new Set(dataset.sortFields);
                        const missingFields = entry.enabled && entry.fieldIds.length === 0;

                        return (
                          <div key={dataset.id} className="bg-surface">
                            {/* Dataset Header Row */}
                            <div
                              className={`px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 transition-colors ${
                                entry.enabled ? "bg-brand-soft/25" : ""
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={entry.enabled}
                                  aria-label={`授予对象 ${dataset.label}`}
                                  onClick={() => toggleDataset(dataset)}
                                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                                    entry.enabled ? "bg-brand" : "bg-line-strong"
                                  }`}
                                >
                                  <span
                                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                                      entry.enabled ? "translate-x-4.5" : "translate-x-1"
                                    }`}
                                  />
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpanded((prev) => ({
                                      ...prev,
                                      [dataset.id]: !isOpen,
                                    }))
                                  }
                                  className="flex items-center gap-2 min-w-0 text-left group"
                                >
                                  {isOpen ? (
                                    <ChevronDown
                                      className="w-4 h-4 text-ink-muted shrink-0"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <ChevronRight
                                      className="w-4 h-4 text-ink-muted shrink-0"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="text-[0.9375rem] font-semibold text-ink group-hover:text-brand transition-colors">
                                        {dataset.label}
                                      </span>
                                      <span className="font-mono text-[0.75rem] text-ink-muted">
                                        {dataset.id}
                                      </span>
                                    </div>
                                    {dataset.description && (
                                      <p className="text-[0.75rem] text-ink-muted line-clamp-1 mt-0.5">
                                        {dataset.description}
                                      </p>
                                    )}
                                  </div>
                                </button>
                              </div>

                              <div className="flex items-center gap-2.5 shrink-0">
                                {missingFields ? (
                                  <span className="inline-flex items-center gap-1 text-[0.75rem] font-medium text-danger bg-danger-soft px-2 py-0.5 rounded-md">
                                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>请至少选 1 列</span>
                                  </span>
                                ) : (
                                  <span
                                    className={`text-[0.8125rem] tabular-nums font-medium ${
                                      entry.enabled ? "text-brand" : "text-ink-muted"
                                    }`}
                                  >
                                    {entry.enabled ? entry.fieldIds.length : 0} / {dataset.fields.length} 字段
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Expanded Field Checkboxes */}
                            {isOpen && (
                              <div className="px-4 sm:px-5 pb-4 pt-2 border-t border-line/70 bg-muted-surface/40 space-y-3">
                                {entry.enabled ? (
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[0.75rem]">
                                    <span className="text-ink-muted">
                                      建议保留分页键以支持续页，保留人员标识以便按工号去重统计。
                                    </span>
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setDatasetFields(dataset, "all")}
                                        className="font-medium text-brand hover:text-brand-hover transition-colors"
                                      >
                                        全选
                                      </button>
                                      <span className="text-line-strong">·</span>
                                      <button
                                        type="button"
                                        onClick={() => setDatasetFields(dataset, "invert")}
                                        className="font-medium text-ink-secondary hover:text-ink transition-colors"
                                      >
                                        反选
                                      </button>
                                      <span className="text-line-strong">·</span>
                                      <button
                                        type="button"
                                        onClick={() => setDatasetFields(dataset, "none")}
                                        className="font-medium text-ink-muted hover:text-danger transition-colors"
                                      >
                                        清空
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <p className="text-[0.8125rem] text-ink-muted">
                                    开启上方开关后，可勾选该角色允许查看的字段。
                                  </p>
                                )}

                                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2 max-h-[320px] overflow-y-auto surface-scroll pr-1">
                                  {dataset.fields.map((field) => {
                                    const checked = entry.enabled && selectedSet.has(field.id);
                                    const isSort = sortSet.has(field.id);
                                    const isPerson = dataset.personField === field.id;
                                    return (
                                      <label
                                        key={field.id}
                                        className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors ${
                                          !entry.enabled
                                            ? "border-line/70 bg-surface/50 opacity-55 cursor-not-allowed"
                                            : checked
                                              ? "border-brand-border bg-surface cursor-pointer"
                                              : "border-line bg-surface/75 hover:border-line-strong cursor-pointer"
                                        }`}
                                      >
                                        <input
                                          type="checkbox"
                                          disabled={!entry.enabled}
                                          checked={checked}
                                          onChange={() => toggleField(dataset.id, field.id)}
                                          className="mt-0.5 h-4 w-4 accent-brand rounded shrink-0"
                                        />
                                        <div className="min-w-0 flex-1">
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className="text-[0.8125rem] font-medium text-ink truncate">
                                              {field.label}
                                            </span>
                                            {isSort && (
                                              <span
                                                title="分页键"
                                                className="inline-flex items-center gap-0.5 text-[0.6875rem] px-1.5 py-0.2 rounded bg-brand-soft text-brand font-medium"
                                              >
                                                <KeyRound className="w-2.5 h-2.5" aria-hidden="true" />
                                                分页键
                                              </span>
                                            )}
                                            {isPerson && (
                                              <span
                                                title="人员标识"
                                                className="inline-flex items-center gap-0.5 text-[0.6875rem] px-1.5 py-0.2 rounded bg-indigo-soft text-indigo font-medium"
                                              >
                                                <UserCheck className="w-2.5 h-2.5" aria-hidden="true" />
                                                人员标识
                                              </span>
                                            )}
                                          </div>
                                          <div className="font-mono text-[0.75rem] text-ink-muted truncate mt-0.5">
                                            {field.name} · {field.dataType}
                                          </div>
                                        </div>
                                      </label>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Shared Codebooks Reference */}
                  {sharedDatasets.length > 0 && (
                    <section className="rounded-xl border border-line bg-surface px-5 py-4 space-y-2.5">
                      <div className="flex items-center gap-2 text-[0.875rem] font-semibold text-ink">
                        <Globe className="w-4 h-4 text-amber" aria-hidden="true" />
                        <span>自动可见的共享码表（{sharedDatasets.length} 个）</span>
                      </div>
                      <p className="text-[0.8125rem] text-ink-muted">
                        以下对象已发布为共享码表，所有已认证工号均可直接访问其全部已开放字段，无需在角色中逐一勾选。
                      </p>
                      <div className="flex flex-wrap gap-2 pt-1">
                        {sharedDatasets.map((item) => (
                          <span
                            key={item.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-border bg-amber-soft/60 px-2.5 py-1 text-[0.8125rem] text-ink"
                          >
                            <span className="font-medium">{item.label}</span>
                            <span className="font-mono text-[0.75rem] text-ink-muted">
                              {item.id}
                            </span>
                          </span>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
