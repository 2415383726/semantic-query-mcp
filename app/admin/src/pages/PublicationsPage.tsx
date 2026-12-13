import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Database,
  Eye,
  Globe,
  KeyRound,
  ListFilter,
  Lock,
  Plus,
  Save,
  Search,
  SlidersHorizontal,
  Table2,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { api } from "../api";
import type { ConfirmOptions } from "../components/ConfirmModal";
import { SourceObjectPickerModal } from "../components/SourceObjectPickerModal";
import { TagInput } from "../components/TagInput";
import type { ToastTone } from "../components/Toast";
import {
  DEPARTMENT_COLUMN,
  GRAIN_TYPE_LABELS,
  type DatabaseColumn,
  type DatabaseObject,
  type DatasetScope,
  type GrainType,
  type PublicationPayload,
  type PublishedDataset,
  type PublishedMetric,
  type PublishedRelation,
} from "../types";
import { FieldDrawer, type FieldDraft } from "./FieldDrawer";

interface PublicationsPageProps {
  objects: DatabaseObject[];
  datasets: PublishedDataset[];
  relations: PublishedRelation[];
  metrics: PublishedMetric[];
  initialSelectedObject: string | null;
  openPickerOnMount: boolean;
  onConsumeIntent: () => void;
  onChanged: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onConfirm: (options: ConfirmOptions) => Promise<boolean>;
  onNotify: (message: string, tone?: ToastTone) => void;
}

interface DatasetDraft {
  label: string;
  scope: DatasetScope;
  grainType: GrainType | "";
  grain: string;
  aliases: string[];
  descriptionOverride: string;
  personField: string;
  sortFields: string[];
  fields: FieldDraft[];
}

function buildDraft(
  sourceColumns: DatabaseColumn[],
  existing: PublishedDataset | undefined,
): DatasetDraft {
  const publishedMap = new Map(existing?.fields.map((f) => [f.name, f]));
  const fields: FieldDraft[] = sourceColumns.map((col) => {
    const pub = publishedMap.get(col.name);
    return {
      name: col.name,
      dataType: col.dataType,
      sourceDescription: col.description,
      active: existing ? Boolean(pub) : true,
      label: pub?.label ?? "",
      descriptionOverride: pub?.descriptionOverride ?? "",
      filterValues: pub?.filterValues ?? false,
      aliases: pub?.aliases ? [...pub.aliases] : [],
      businessType: pub?.businessType ?? "",
      unit: pub?.unit ?? "",
      valueLabels: pub?.valueLabels
        ? Object.entries(pub.valueLabels).map(([key, label]) => ({ key, label }))
        : [],
    };
  });

  const existingSort =
    existing?.sortFields.filter((name) => fields.some((f) => f.name === name && f.active)) ?? [];

  return {
    label: existing?.label ?? "",
    scope: existing?.scope ?? "department",
    grainType: existing?.grainType ?? "",
    grain: existing?.grain ?? "",
    aliases: existing?.aliases ? [...existing.aliases] : [],
    descriptionOverride: existing?.descriptionOverride ?? "",
    personField: existing?.personField ?? "",
    sortFields: existingSort,
    fields,
  };
}

function countAdvancedConfig(field: FieldDraft): number {
  let count = 0;
  if (field.aliases.length > 0) count++;
  if (field.businessType.trim()) count++;
  if (field.unit.trim()) count++;
  if (field.valueLabels.length > 0) count++;
  return count;
}

export function PublicationsPage({
  objects,
  datasets,
  relations,
  metrics,
  initialSelectedObject,
  openPickerOnMount,
  onConsumeIntent,
  onChanged,
  onDirtyChange,
  onConfirm,
  onNotify,
}: PublicationsPageProps) {
  const [publishedSearch, setPublishedSearch] = useState("");
  const [scopeFilter, setScopeFilter] = useState<"all" | "department" | "shared">("all");
  const [selectedName, setSelectedName] = useState<string>("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const [loadingColumns, setLoadingColumns] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<DatasetDraft | null>(null);
  const [baselineHash, setBaselineHash] = useState("");
  const [fieldSearch, setFieldSearch] = useState("");
  const [fieldFilter, setFieldFilter] = useState<"all" | "active" | "inactive">("all");
  const [editingFieldName, setEditingFieldName] = useState<string | null>(null);

  const datasetMap = useMemo(() => new Map(datasets.map((d) => [d.id, d])), [datasets]);
  const objectMap = useMemo(() => new Map(objects.map((o) => [o.name, o])), [objects]);

  const selectedObject = selectedName ? objectMap.get(selectedName) : undefined;
  const currentPublished = selectedName ? datasetMap.get(selectedName) : undefined;
  const isStagingNew = Boolean(selectedObject && !currentPublished);

  const isDirty = useMemo(() => {
    if (!draft || !baselineHash) return false;
    return JSON.stringify(draft) !== baselineHash;
  }, [draft, baselineHash]);

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  // Handle cross-page navigation intents (inspect dataset OR open search picker)
  useEffect(() => {
    if (openPickerOnMount) {
      setPickerOpen(true);
      onConsumeIntent();
      return;
    }
    if (initialSelectedObject && objectMap.has(initialSelectedObject)) {
      setSelectedName(initialSelectedObject);
      setMobileDetailOpen(true);
      onConsumeIntent();
      return;
    }
    if (!selectedName && datasets.length > 0) {
      setSelectedName(datasets[0]!.id);
    }
  }, [initialSelectedObject, openPickerOnMount, objectMap, datasets, selectedName, onConsumeIntent]);

  // Load columns when selected object or datasets update
  useEffect(() => {
    if (!selectedName) {
      setDraft(null);
      setBaselineHash("");
      return;
    }
    let cancelled = false;
    setLoadingColumns(true);
    setFieldSearch("");
    setFieldFilter("all");
    setEditingFieldName(null);

    api
      .listColumns(selectedName)
      .then((columns) => {
        if (cancelled) return;
        const nextDraft = buildDraft(columns, datasetMap.get(selectedName));
        setDraft(nextDraft);
        setBaselineHash(JSON.stringify(nextDraft));
      })
      .catch((error) => {
        if (cancelled) return;
        setDraft(null);
        setBaselineHash("");
        onNotify(error instanceof Error ? error.message : "读取字段列表失败。", "error");
      })
      .finally(() => {
        if (!cancelled) setLoadingColumns(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedName, datasetMap, onNotify]);

  async function selectObject(name: string) {
    if (name === selectedName) {
      setMobileDetailOpen(true);
      return;
    }
    if (isDirty) {
      const proceed = await onConfirm({
        title: "放弃未保存的发布修改？",
        description: `对象 ${selectedName} 有尚未保存的配置更改，切换对象将丢弃这些修改。`,
        confirmLabel: "放弃并切换",
        tone: "warning",
      });
      if (!proceed) return;
    }
    setSelectedName(name);
    setMobileDetailOpen(true);
  }

  async function handleDiscardStaging() {
    if (isDirty) {
      const proceed = await onConfirm({
        title: "放弃当前待发布草稿？",
        description: `将关闭未发布的源对象 ${selectedName}，已修改内容不会保存。`,
        confirmLabel: "放弃草稿",
        tone: "warning",
      });
      if (!proceed) return;
    }
    setSelectedName(datasets[0]?.id ?? "");
    if (datasets.length === 0) setMobileDetailOpen(false);
  }

  const departmentCount = useMemo(
    () => datasets.filter((d) => d.scope === "department").length,
    [datasets],
  );
  const sharedCount = datasets.length - departmentCount;

  const filteredPublished = useMemo(() => {
    const term = publishedSearch.trim().toLowerCase();
    return datasets.filter((dataset) => {
      if (scopeFilter !== "all" && dataset.scope !== scopeFilter) return false;
      if (!term) return true;
      return (
        dataset.name.toLowerCase().includes(term) ||
        dataset.label.toLowerCase().includes(term) ||
        dataset.description.toLowerCase().includes(term) ||
        (dataset.aliases?.some((a) => a.toLowerCase().includes(term)) ?? false)
      );
    });
  }, [datasets, publishedSearch, scopeFilter]);

  const hasDepartmentColumn = useMemo(
    () => draft?.fields.some((f) => f.name === DEPARTMENT_COLUMN) ?? true,
    [draft],
  );

  const activeFieldCount = useMemo(
    () => draft?.fields.filter((f) => f.active).length ?? 0,
    [draft],
  );

  const visibleFields = useMemo(() => {
    if (!draft) return [];
    const term = fieldSearch.trim().toLowerCase();
    return draft.fields.filter((field) => {
      if (fieldFilter === "active" && !field.active) return false;
      if (fieldFilter === "inactive" && field.active) return false;
      if (!term) return true;
      return (
        field.name.toLowerCase().includes(term) ||
        field.label.toLowerCase().includes(term) ||
        field.sourceDescription.toLowerCase().includes(term) ||
        field.descriptionOverride.toLowerCase().includes(term) ||
        field.dataType.toLowerCase().includes(term)
      );
    });
  }, [draft, fieldSearch, fieldFilter]);

  const editingField = useMemo(
    () =>
      editingFieldName && draft
        ? draft.fields.find((f) => f.name === editingFieldName) ?? null
        : null,
    [editingFieldName, draft],
  );

  function updateField(name: string, patch: Partial<FieldDraft>) {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextFields = prev.fields.map((field) =>
        field.name === name ? { ...field, ...patch } : field,
      );
      let nextSort = prev.sortFields;
      let nextPerson = prev.personField;
      if (patch.active === false) {
        nextSort = prev.sortFields.filter((id) => id !== name);
        if (prev.personField === name) nextPerson = "";
      }
      return { ...prev, fields: nextFields, sortFields: nextSort, personField: nextPerson };
    });
  }

  function toggleSortKey(name: string) {
    setDraft((prev) => {
      if (!prev) return prev;
      const exists = prev.sortFields.includes(name);
      return {
        ...prev,
        sortFields: exists
          ? prev.sortFields.filter((id) => id !== name)
          : [...prev.sortFields, name],
      };
    });
  }

  function moveSortKey(name: string, direction: -1 | 1) {
    setDraft((prev) => {
      if (!prev) return prev;
      const idx = prev.sortFields.indexOf(name);
      const target = idx + direction;
      if (idx < 0 || target < 0 || target >= prev.sortFields.length) return prev;
      const next = [...prev.sortFields];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved!);
      return { ...prev, sortFields: next };
    });
  }

  function togglePersonField(name: string) {
    setDraft((prev) => {
      if (!prev) return prev;
      return { ...prev, personField: prev.personField === name ? "" : name };
    });
  }

  function setAllVisibleActive(active: boolean) {
    setDraft((prev) => {
      if (!prev) return prev;
      const visibleNames = new Set(visibleFields.map((f) => f.name));
      const nextFields = prev.fields.map((field) =>
        visibleNames.has(field.name) ? { ...field, active } : field,
      );
      const activeNames = new Set(nextFields.filter((f) => f.active).map((f) => f.name));
      return {
        ...prev,
        fields: nextFields,
        sortFields: prev.sortFields.filter((id) => activeNames.has(id)),
        personField: activeNames.has(prev.personField) ? prev.personField : "",
      };
    });
  }

  async function handlePublish() {
    if (!draft || !selectedName) return;
    const chosen = draft.fields.filter((f) => f.active);
    if (chosen.length === 0) {
      onNotify("请至少开放一个字段后再发布。", "error");
      return;
    }
    if (draft.scope === "department" && !hasDepartmentColumn) {
      onNotify(`按部门授权的对象需要包含 ${DEPARTMENT_COLUMN} 字段。`, "error");
      return;
    }
    if (draft.scope === "shared") {
      const ok = await onConfirm({
        title: "确认发布为共享码表？",
        description:
          "共享码表的全部开放字段将对所有已认证工号直接可见，不检查角色授权和部门数据范围。",
        details: [
          `源对象：${selectedName}`,
          `开放字段：${chosen.length} 个`,
          "若该表包含员工或部门业务记录，请改选“按部门授权”并由数据库提供含 DEPT_ID 的视图。",
        ],
        confirmLabel: "确认发布共享码表",
        tone: "warning",
      });
      if (!ok) return;
    }

    const payload: PublicationPayload = {
      name: selectedName,
      scope: draft.scope,
      label: draft.label.trim() || undefined,
      description: draft.descriptionOverride,
      grain: draft.grain.trim() || undefined,
      grainType: draft.grainType || undefined,
      aliases: draft.aliases.length > 0 ? draft.aliases : undefined,
      personField: draft.personField || undefined,
      sortFields: draft.sortFields,
      fields: chosen.map((field) => ({
        name: field.name,
        label: field.label.trim() || undefined,
        description: field.descriptionOverride,
        aliases: field.aliases.length > 0 ? field.aliases : undefined,
        unit: field.unit.trim() || undefined,
        businessType: field.businessType.trim() || undefined,
        valueLabels:
          field.valueLabels.length > 0
            ? Object.fromEntries(field.valueLabels.map((item) => [item.key, item.label]))
            : undefined,
        filterValues: field.filterValues,
      })),
    };

    setSaving(true);
    try {
      await api.publishDataset(payload);
      await onChanged();
      onNotify(`已保存 ${draft.label.trim() || selectedName} 的发布配置。`, "success");
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "保存发布配置失败。", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleUnpublish() {
    if (!selectedName || !currentPublished) return;
    const affectedRelations = relations.filter(
      (r) => r.fromDataset === selectedName || r.toDataset === selectedName,
    );
    const affectedMetrics = metrics.filter((m) => m.datasetId === selectedName);
    const details = [
      `将清除所有角色对「${currentPublished.label}」的表列授权`,
      ...(affectedRelations.length > 0
        ? [`将级联删除 ${affectedRelations.length} 条关联的联查关系`]
        : []),
      ...(affectedMetrics.length > 0
        ? [`将级联删除 ${affectedMetrics.length} 个归属该对象的统计指标`]
        : []),
    ];

    const confirmed = await onConfirm({
      title: `取消发布「${currentPublished.label}」？`,
      description: "取消发布后，Agent 将无法再发现或查询此对象，且已关联的权限和定义会一并移除。",
      details,
      confirmLabel: "确认取消发布",
      tone: "danger",
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      const remaining = datasets.filter((d) => d.id !== selectedName);
      await api.removeDataset(selectedName);
      await onChanged();
      setSelectedName(remaining[0]?.id ?? "");
      if (remaining.length === 0) setMobileDetailOpen(false);
      onNotify(`已取消发布 ${currentPublished.label}。`, "success");
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "取消发布失败。", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 lg:overflow-hidden">
      {/* Left Master Pane: Published Datasets ONLY + Search-to-Publish CTA */}
      <section
        aria-label="已发布对象列表"
        className={`${
          mobileDetailOpen ? "hidden lg:flex" : "flex"
        } flex-col w-full lg:w-72 xl:w-76 shrink-0 bg-surface border-r border-line min-h-0 lg:h-full`}
      >
        <div className="p-4 border-b border-line space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-[1rem] font-semibold text-ink">已发布对象</h1>
              <p className="text-[0.75rem] text-ink-muted tabular-nums mt-0.5 whitespace-nowrap">
                已发布 {datasets.length} · 源库 {objects.length.toLocaleString()} 张
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-[0.8125rem] font-medium transition-colors shrink-0 shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>发布新表</span>
            </button>
          </div>

          <div className="relative">
            <Search
              className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={publishedSearch}
              onChange={(event) => setPublishedSearch(event.target.value)}
              placeholder="筛选已发布的表或名称…"
              aria-label="筛选已发布对象"
              className="w-full h-9 rounded-lg border border-line-strong bg-muted-surface/60 pl-9 pr-3 text-[0.8125rem] text-ink placeholder:text-ink-muted/75 focus:bg-surface focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
            />
          </div>

          <div className="grid grid-cols-3 rounded-lg bg-muted-surface p-0.5 border border-line text-[0.75rem]">
            {(
              [
                ["all", `全部 (${datasets.length})`],
                ["department", `按部门 (${departmentCount})`],
                ["shared", `共享 (${sharedCount})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setScopeFilter(key)}
                className={`py-1.5 rounded-md font-medium tabular-nums transition-colors ${
                  scopeFilter === key
                    ? "bg-surface text-brand shadow-xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Pinned temporary staging banner when user picked an unpublished table */}
        {isStagingNew && selectedObject && (
          <div className="px-4 py-3 bg-brand-soft/80 border-b border-brand-border shrink-0 flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-[0.75rem] font-semibold px-1.5 py-0.2 rounded bg-brand text-white">
                  待发布草稿
                </span>
                <span className="font-mono text-[0.8125rem] font-semibold text-brand truncate">
                  {selectedObject.name}
                </span>
              </div>
              <p className="mt-1 text-[0.75rem] text-ink-secondary line-clamp-1">
                {selectedObject.description || "完成右侧字段配置后点击发布生效"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleDiscardStaging()}
              aria-label="取消待发布草稿"
              className="p-1 rounded text-ink-muted hover:text-ink hover:bg-surface/70 transition-colors"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto surface-scroll divide-y divide-line/70">
          {filteredPublished.length === 0 ? (
            <div className="px-5 py-10 text-center space-y-2.5">
              <p className="text-[0.8125rem] text-ink-muted">
                {datasets.length === 0
                  ? "当前尚未发布任何表或视图。"
                  : "没有匹配的已发布对象。"}
              </p>
              {datasets.length === 0 && (
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-brand-border bg-brand-soft text-brand text-[0.8125rem] font-medium hover:bg-brand hover:text-white transition-colors"
                >
                  <Search className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>从源库搜索并发布</span>
                </button>
              )}
            </div>
          ) : (
            filteredPublished.map((dataset) => {
              const obj = objectMap.get(dataset.name);
              const active = dataset.id === selectedName;
              return (
                <button
                  key={dataset.id}
                  type="button"
                  onClick={() => void selectObject(dataset.id)}
                  className={`w-full text-left px-4 py-3 transition-colors flex items-start gap-2.5 border-l-2 ${
                    active
                      ? "bg-brand-soft/75 border-l-brand"
                      : "border-l-transparent hover:bg-muted-surface"
                  }`}
                >
                  {obj?.kind === "view" ? (
                    <Eye
                      className={`w-4 h-4 shrink-0 mt-0.5 ${active ? "text-brand" : "text-ink-muted"}`}
                      aria-hidden="true"
                    />
                  ) : (
                    <Table2
                      className={`w-4 h-4 shrink-0 mt-0.5 ${active ? "text-brand" : "text-ink-muted"}`}
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[0.875rem] truncate ${
                          active ? "text-brand font-semibold" : "text-ink font-medium"
                        }`}
                      >
                        {dataset.label}
                      </span>
                      <span
                        className={`text-[0.75rem] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                          dataset.scope === "shared"
                            ? "bg-amber-soft text-amber"
                            : "bg-brand-soft text-brand"
                        }`}
                      >
                        {dataset.scope === "shared" ? "共享" : "按部门"}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2 text-[0.75rem] text-ink-muted">
                      <span className="font-mono truncate">{dataset.name}</span>
                      <span className="tabular-nums shrink-0">{dataset.fields.length} 列</span>
                    </div>
                    {dataset.description && (
                      <p className="mt-1 text-[0.75rem] text-ink-muted line-clamp-1">
                        {dataset.description}
                      </p>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Right Detail Editor */}
      <section
        aria-label="发布对象配置"
        className={`${
          mobileDetailOpen ? "flex" : "hidden lg:flex"
        } flex-1 min-w-0 min-h-0 flex-col bg-canvas lg:h-full lg:overflow-hidden`}
      >
        {!selectedObject ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <Database className="w-9 h-9 text-brand/55" aria-hidden="true" />
            <p className="mt-3 text-[0.9375rem] font-semibold text-ink">
              选择已发布对象编辑，或检索新表发布
            </p>
            <p className="mt-1.5 text-[0.8125rem] text-ink-muted max-w-md">
              业务库包含大量表与视图，左侧目录仅保留你已发布的对象。需要开放新表时，直接点击下方按钮按表名或注释搜索。
            </p>
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="mt-5 inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-[0.875rem] font-medium transition-colors shadow-xs"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              <span>检索并发布达梦表/视图</span>
            </button>
          </div>
        ) : (
          <>
            {/* Sticky Editor Action Header */}
            <div className="bg-surface border-b border-line px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileDetailOpen(false)}
                  className="lg:hidden p-1.5 -ml-1 rounded-lg text-ink-secondary hover:bg-subtle transition-colors"
                  aria-label="返回已发布对象列表"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-[1.0625rem] font-semibold text-ink truncate">
                      {draft?.label.trim() || selectedObject.name}
                    </h2>
                    <span
                      className={`text-[0.75rem] font-medium px-2 py-0.5 rounded-md ${
                        currentPublished
                          ? "bg-success-soft text-success"
                          : "bg-brand-soft text-brand"
                      }`}
                    >
                      {currentPublished ? "已发布" : "待发布草稿"}
                    </span>
                    {isDirty && (
                      <span className="text-[0.75rem] font-medium px-2 py-0.5 rounded-md bg-amber-soft text-amber">
                        有未保存修改
                      </span>
                    )}
                  </div>
                  <p className="text-[0.8125rem] text-ink-muted font-mono truncate mt-0.5">
                    {selectedObject.name} · {selectedObject.kind === "view" ? "视图" : "数据表"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {currentPublished ? (
                  <button
                    type="button"
                    onClick={() => void handleUnpublish()}
                    disabled={saving || loadingColumns}
                    className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-danger-border bg-surface text-danger text-[0.8125rem] font-medium hover:bg-danger-soft transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>取消发布</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleDiscardStaging()}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink-secondary text-[0.8125rem] font-medium hover:bg-subtle transition-colors disabled:opacity-50"
                  >
                    <span>取消草稿</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handlePublish()}
                  disabled={saving || loadingColumns || !draft || activeFieldCount === 0}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-[0.875rem] font-medium transition-colors disabled:opacity-50 shadow-xs"
                >
                  <Save className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {saving ? "正在保存…" : currentPublished ? "保存发布更新" : "确认发布到目录"}
                  </span>
                </button>
              </div>
            </div>

            {/* Scrollable Editor Content */}
            <div className="flex-1 min-h-0 overflow-y-auto surface-scroll p-4 sm:p-6">
              {loadingColumns || !draft ? (
                <div className="max-w-6xl mx-auto py-16 text-center text-[0.875rem] text-ink-muted">
                  正在读取达梦表结构与字段注释…
                </div>
              ) : (
                <div className="max-w-6xl mx-auto space-y-6">
                  {/* Section 1: Basic Metadata & Scope */}
                  <section className="rounded-xl border border-line bg-surface overflow-hidden shadow-[0_1px_2px_rgba(14,27,42,0.03)]">
                    <div className="px-5 py-3.5 border-b border-line bg-muted-surface/60">
                      <h3 className="text-[0.9375rem] font-semibold text-ink">基础信息与数据范围</h3>
                    </div>

                    <div className="p-5 space-y-5">
                      {/* Scope Radio Selection */}
                      <fieldset className="space-y-2.5">
                        <legend className="text-[0.8125rem] font-medium text-ink">数据访问范围</legend>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <label
                            className={`flex items-start gap-3 rounded-lg border p-3.5 cursor-pointer transition-colors ${
                              draft.scope === "department"
                                ? "border-brand bg-brand-soft/50"
                                : "border-line hover:border-line-strong bg-surface"
                            }`}
                          >
                            <input
                              type="radio"
                              name="scope"
                              value="department"
                              checked={draft.scope === "department"}
                              onChange={() => setDraft({ ...draft, scope: "department" })}
                              className="mt-1 accent-brand"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-[0.875rem] font-semibold text-ink">
                                <Lock className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
                                <span>按部门授权</span>
                              </div>
                              <p className="mt-1 text-[0.8125rem] text-ink-muted leading-snug">
                                业务表推荐模式。行数据按员工部门清单限流，字段可见性由角色授权控制。
                              </p>
                            </div>
                          </label>

                          <label
                            className={`flex items-start gap-3 rounded-lg border p-3.5 cursor-pointer transition-colors ${
                              draft.scope === "shared"
                                ? "border-amber bg-amber-soft/65"
                                : "border-line hover:border-line-strong bg-surface"
                            }`}
                          >
                            <input
                              type="radio"
                              name="scope"
                              value="shared"
                              checked={draft.scope === "shared"}
                              onChange={() => setDraft({ ...draft, scope: "shared" })}
                              className="mt-1 accent-amber"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-[0.875rem] font-semibold text-ink">
                                <Globe className="w-3.5 h-3.5 text-amber" aria-hidden="true" />
                                <span>共享码表</span>
                              </div>
                              <p className="mt-1 text-[0.8125rem] text-ink-muted leading-snug">
                                公共参考数据（如人员类别码表）。所有已认证工号均可查看全部开放字段。
                              </p>
                            </div>
                          </label>
                        </div>

                        {draft.scope === "department" && !hasDepartmentColumn && (
                          <div
                            role="alert"
                            className="flex items-start gap-2.5 rounded-lg border border-danger-border bg-danger-soft px-3.5 py-2.5 text-[0.8125rem] text-danger"
                          >
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                            <span>
                              源对象缺少 <span className="font-mono font-semibold">{DEPARTMENT_COLUMN}</span> 列，无法以“按部门授权”发布。请由数据库提供包含该列的视图，或确认为公共参考数据后再选共享码表。
                            </span>
                          </div>
                        )}
                      </fieldset>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label htmlFor="pub-label" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                            业务显示名称
                          </label>
                          <input
                            id="pub-label"
                            type="text"
                            maxLength={256}
                            value={draft.label}
                            onChange={(event) => setDraft({ ...draft, label: event.target.value })}
                            placeholder={selectedObject.name}
                            className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 text-[0.875rem] text-ink placeholder:text-ink-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
                          />
                        </div>

                        <div>
                          <label htmlFor="pub-grain-type" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                            记录类型
                          </label>
                          <select
                            id="pub-grain-type"
                            value={draft.grainType}
                            onChange={(event) =>
                              setDraft({ ...draft, grainType: event.target.value as GrainType | "" })
                            }
                            className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 text-[0.875rem] text-ink focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
                          >
                            <option value="">未指定</option>
                            {(Object.keys(GRAIN_TYPE_LABELS) as GrainType[]).map((key) => (
                              <option key={key} value={key}>
                                {GRAIN_TYPE_LABELS[key]}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label htmlFor="pub-grain" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                            行粒度说明
                          </label>
                          <input
                            id="pub-grain"
                            type="text"
                            maxLength={256}
                            value={draft.grain}
                            onChange={(event) => setDraft({ ...draft, grain: event.target.value })}
                            placeholder="例如：每个在职工号一行 / 一条任职记录一行"
                            className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 text-[0.875rem] text-ink placeholder:text-ink-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
                          />
                        </div>

                        <div>
                          <label htmlFor="pub-aliases" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                            业务别名
                          </label>
                          <TagInput
                            id="pub-aliases"
                            values={draft.aliases}
                            onChange={(next) => setDraft({ ...draft, aliases: next })}
                            placeholder="例如：员工花名册、在岗名册"
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="pub-description" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                          对象说明覆盖
                        </label>
                        <textarea
                          id="pub-description"
                          rows={2}
                          maxLength={2000}
                          value={draft.descriptionOverride}
                          onChange={(event) =>
                            setDraft({ ...draft, descriptionOverride: event.target.value })
                          }
                          placeholder={
                            selectedObject.description ||
                            "写清包含人群、排除条件与数据更新时间，留空则沿用达梦表注释"
                          }
                          className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[0.875rem] text-ink placeholder:text-ink-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
                        />
                        {selectedObject.description && (
                          <p className="mt-1 text-[0.8125rem] text-ink-muted">
                            达梦原注释：{selectedObject.description}（留空时自动沿用）
                          </p>
                        )}
                      </div>
                    </div>
                  </section>

                  {/* Section 2: Pagination Sort Keys & Person Key Summary Bar */}
                  <section className="rounded-xl border border-line bg-surface px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-[0_1px_2px_rgba(14,27,42,0.03)]">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-[0.875rem] font-semibold text-ink">
                        <KeyRound className="w-4 h-4 text-brand shrink-0" aria-hidden="true" />
                        <span>分页排序键顺序</span>
                        <span className="text-[0.8125rem] font-normal text-ink-muted">
                          组合须稳定且能唯一定位每一行
                        </span>
                      </div>
                      {draft.sortFields.length === 0 ? (
                        <p className="text-[0.8125rem] text-ink-muted">
                          尚未选择分页键。请在下方字段表中点击“分页键”标记，支持调整先后顺序。
                        </p>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {draft.sortFields.map((name, idx) => (
                            <span
                              key={name}
                              className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-brand-soft/65 px-2 py-1 text-[0.8125rem] text-ink"
                            >
                              <span className="text-[0.75rem] font-semibold text-brand tabular-nums">
                                {idx + 1}.
                              </span>
                              <span className="font-mono font-medium">{name}</span>
                              {draft.sortFields.length > 1 && (
                                <span className="inline-flex items-center ml-0.5 border-l border-brand-border pl-1">
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => moveSortKey(name, -1)}
                                    aria-label={`前移分页键 ${name}`}
                                    className="p-0.5 text-ink-muted hover:text-ink disabled:opacity-30"
                                  >
                                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === draft.sortFields.length - 1}
                                    onClick={() => moveSortKey(name, 1)}
                                    aria-label={`后移分页键 ${name}`}
                                    className="p-0.5 text-ink-muted hover:text-ink disabled:opacity-30"
                                  >
                                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => toggleSortKey(name)}
                                aria-label={`移除分页键 ${name}`}
                                className="p-0.5 text-ink-muted hover:text-danger transition-colors"
                              >
                                <X className="w-3 h-3" aria-hidden="true" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="md:border-l md:border-line md:pl-5 shrink-0 space-y-1">
                      <div className="flex items-center gap-1.5 text-[0.8125rem] font-medium text-ink-secondary">
                        <UserCheck className="w-4 h-4 text-brand" aria-hidden="true" />
                        <span>人员标识字段</span>
                      </div>
                      <div className="text-[0.8125rem] font-mono text-ink">
                        {draft.personField ? (
                          <span className="inline-flex items-center gap-1.5 text-brand font-medium">
                            <span>{draft.personField}</span>
                            <button
                              type="button"
                              onClick={() => togglePersonField(draft.personField)}
                              aria-label="清除人员标识"
                              className="text-ink-muted hover:text-danger"
                            >
                              <X className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </span>
                        ) : (
                          <span className="font-sans text-ink-muted">未指定（可选工号列）</span>
                        )}
                      </div>
                    </div>
                  </section>

                  {/* Section 3: Columns Table with Dedicated Vertical & Horizontal Scrollbars + Sticky Header */}
                  <section className="rounded-xl border border-line bg-surface overflow-hidden shadow-[0_1px_2px_rgba(14,27,42,0.03)]">
                    <div className="px-5 py-3.5 border-b border-line bg-muted-surface/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <h3 className="text-[0.9375rem] font-semibold text-ink">发布字段</h3>
                        <span className="text-[0.8125rem] text-ink-muted tabular-nums">
                          已开放 {activeFieldCount} / {draft.fields.length} 列
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative">
                          <Search
                            className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            type="search"
                            value={fieldSearch}
                            onChange={(event) => setFieldSearch(event.target.value)}
                            placeholder="筛选字段名或注释…"
                            aria-label="筛选字段"
                            className="h-8 w-44 rounded-lg border border-line-strong bg-surface pl-8 pr-2.5 text-[0.8125rem] text-ink placeholder:text-ink-muted/75 focus:border-brand focus:outline-none transition-colors"
                          />
                        </div>

                        <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-[0.75rem]">
                          {(
                            [
                              ["all", "全部"],
                              ["active", "已开放"],
                              ["inactive", "未开放"],
                            ] as const
                          ).map(([key, label]) => (
                            <button
                              key={key}
                              type="button"
                              onClick={() => setFieldFilter(key)}
                              className={`px-2 py-1 rounded-md font-medium transition-colors ${
                                fieldFilter === key
                                  ? "bg-brand-soft text-brand"
                                  : "text-ink-muted hover:text-ink"
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={() => setAllVisibleActive(true)}
                          className="h-8 px-2.5 rounded-lg border border-line-strong bg-surface text-[0.75rem] font-medium text-ink-secondary hover:text-brand hover:border-brand transition-colors"
                        >
                          全部开放
                        </button>
                        <button
                          type="button"
                          onClick={() => setAllVisibleActive(false)}
                          className="h-8 px-2.5 rounded-lg border border-line-strong bg-surface text-[0.75rem] font-medium text-ink-secondary hover:text-danger hover:border-danger-border transition-colors"
                        >
                          全部关闭
                        </button>
                      </div>
                    </div>

                    {!currentPublished && (
                      <div className="px-5 py-2.5 bg-brand-soft/55 border-b border-line text-[0.8125rem] text-ink-secondary">
                        首次发布默认勾选全部字段，请先关闭身份证号、联系方式、薪酬等无需提供的列，再逐项确认显示名称与属性。
                      </div>
                    )}

                    <div className="max-h-[540px] overflow-auto surface-scroll">
                      <table className="w-full min-w-[960px] border-collapse text-left">
                        <thead className="sticky top-0 z-10 bg-muted-surface shadow-[0_1px_0_0_var(--color-line)]">
                          <tr className="text-[0.75rem] font-semibold text-ink-secondary">
                            <th scope="col" className="py-2.5 pl-5 pr-3 w-16 whitespace-nowrap">
                              开放
                            </th>
                            <th scope="col" className="py-2.5 px-3 min-w-[176px] whitespace-nowrap">
                              源字段与类型
                            </th>
                            <th scope="col" className="py-2.5 px-3 min-w-[136px] whitespace-nowrap">
                              显示名称
                            </th>
                            <th scope="col" className="py-2.5 px-3 min-w-[196px] whitespace-nowrap">
                              说明覆盖
                            </th>
                            <th scope="col" className="py-2.5 px-3 min-w-[216px] whitespace-nowrap">
                              字段能力标记
                            </th>
                            <th scope="col" className="py-2.5 pl-3 pr-5 w-28 whitespace-nowrap text-right">
                              业务配置
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line/80">
                          {visibleFields.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-10 text-center text-[0.8125rem] text-ink-muted">
                                没有匹配的字段。
                              </td>
                            </tr>
                          ) : (
                            visibleFields.map((field) => {
                              const sortIndex = draft.sortFields.indexOf(field.name);
                              const isPerson = draft.personField === field.name;
                              const advancedCount = countAdvancedConfig(field);

                              return (
                                <tr
                                  key={field.name}
                                  className={`transition-colors ${
                                    field.active
                                      ? "bg-surface hover:bg-muted-surface/45"
                                      : "bg-muted-surface/45 opacity-60"
                                  }`}
                                >
                                  <td className="py-3 pl-5 pr-3 align-middle">
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={field.active}
                                      aria-label={`开放字段 ${field.name}`}
                                      onClick={() => updateField(field.name, { active: !field.active })}
                                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                                        field.active ? "bg-brand" : "bg-line-strong"
                                      }`}
                                    >
                                      <span
                                        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                                          field.active ? "translate-x-4.5" : "translate-x-1"
                                        }`}
                                      />
                                    </button>
                                  </td>

                                  <td className="py-3 px-3 align-middle">
                                    <div className="font-mono text-[0.8125rem] font-medium text-ink break-all">
                                      {field.name}
                                    </div>
                                    <div className="mt-0.5 flex items-center gap-1.5 text-[0.75rem] text-ink-muted">
                                      <span className="font-mono">{field.dataType}</span>
                                      {field.name === DEPARTMENT_COLUMN && (
                                        <span className="px-1.5 py-0.2 rounded bg-subtle text-ink-secondary font-sans">
                                          部门列
                                        </span>
                                      )}
                                    </div>
                                    {field.sourceDescription && (
                                      <div
                                        className="mt-0.5 text-[0.75rem] text-ink-muted truncate max-w-[12rem]"
                                        title={field.sourceDescription}
                                      >
                                        {field.sourceDescription}
                                      </div>
                                    )}
                                  </td>

                                  <td className="py-3 px-3 align-middle">
                                    <input
                                      type="text"
                                      maxLength={256}
                                      disabled={!field.active}
                                      value={field.label}
                                      onChange={(event) =>
                                        updateField(field.name, { label: event.target.value })
                                      }
                                      placeholder={field.name}
                                      aria-label={`${field.name} 的显示名称`}
                                      className="w-full h-8 rounded-md border border-line-strong bg-surface px-2.5 text-[0.8125rem] text-ink placeholder:text-ink-muted/65 focus:border-brand focus:outline-none disabled:bg-muted-surface transition-colors"
                                    />
                                  </td>

                                  <td className="py-3 px-3 align-middle">
                                    <input
                                      type="text"
                                      maxLength={2000}
                                      disabled={!field.active}
                                      value={field.descriptionOverride}
                                      onChange={(event) =>
                                        updateField(field.name, {
                                          descriptionOverride: event.target.value,
                                        })
                                      }
                                      placeholder={field.sourceDescription || "留空沿用达梦注释"}
                                      aria-label={`${field.name} 的说明`}
                                      className="w-full h-8 rounded-md border border-line-strong bg-surface px-2.5 text-[0.8125rem] text-ink placeholder:text-ink-muted/65 focus:border-brand focus:outline-none disabled:bg-muted-surface transition-colors"
                                    />
                                  </td>

                                  <td className="py-3 px-3 align-middle">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <button
                                        type="button"
                                        disabled={!field.active}
                                        aria-pressed={sortIndex >= 0}
                                        onClick={() => toggleSortKey(field.name)}
                                        title="用于稳定翻页排序"
                                        className={`inline-flex items-center gap-1 h-7 px-2 rounded-md border text-[0.75rem] font-medium transition-colors disabled:opacity-45 ${
                                          sortIndex >= 0
                                            ? "border-brand-border bg-brand-soft text-brand"
                                            : "border-line bg-surface text-ink-muted hover:text-ink hover:border-line-strong"
                                        }`}
                                      >
                                        <KeyRound className="w-3 h-3" aria-hidden="true" />
                                        <span>
                                          分页键{sortIndex >= 0 ? ` #${sortIndex + 1}` : ""}
                                        </span>
                                      </button>

                                      <button
                                        type="button"
                                        disabled={!field.active}
                                        aria-pressed={field.filterValues}
                                        onClick={() =>
                                          updateField(field.name, {
                                            filterValues: !field.filterValues,
                                          })
                                        }
                                        title="允许 Agent 查询可见候选取值（适合类别、状态等枚举）"
                                        className={`inline-flex items-center gap-1 h-7 px-2 rounded-md border text-[0.75rem] font-medium transition-colors disabled:opacity-45 ${
                                          field.filterValues
                                            ? "border-brand-border bg-brand-soft text-brand"
                                            : "border-line bg-surface text-ink-muted hover:text-ink hover:border-line-strong"
                                        }`}
                                      >
                                        <ListFilter className="w-3 h-3" aria-hidden="true" />
                                        <span>候选值</span>
                                      </button>

                                      <button
                                        type="button"
                                        disabled={!field.active}
                                        aria-pressed={isPerson}
                                        onClick={() => togglePersonField(field.name)}
                                        title="标记为稳定人员标识（如工号），每个对象最多一列"
                                        className={`inline-flex items-center gap-1 h-7 px-2 rounded-md border text-[0.75rem] font-medium transition-colors disabled:opacity-45 ${
                                          isPerson
                                            ? "border-indigo-border bg-indigo-soft text-indigo"
                                            : "border-line bg-surface text-ink-muted hover:text-ink hover:border-line-strong"
                                        }`}
                                      >
                                        <UserCheck className="w-3 h-3" aria-hidden="true" />
                                        <span>人员标识</span>
                                      </button>
                                    </div>
                                  </td>

                                  <td className="py-3 pl-3 pr-5 align-middle text-right">
                                    <button
                                      type="button"
                                      disabled={!field.active}
                                      onClick={() => setEditingFieldName(field.name)}
                                      className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-[0.75rem] font-medium transition-colors disabled:opacity-45 ${
                                        advancedCount > 0
                                          ? "border-brand-border bg-brand-soft/70 text-brand hover:bg-brand-soft"
                                          : "border-line-strong bg-surface text-ink-secondary hover:text-ink hover:bg-subtle"
                                      }`}
                                    >
                                      <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>{advancedCount > 0 ? `已配 ${advancedCount}` : "配置"}</span>
                                    </button>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </div>
              )}
            </div>
          </>
        )}
      </section>

      <FieldDrawer
        field={editingField}
        onClose={() => setEditingFieldName(null)}
        onSave={(updated) => {
          if (!editingFieldName) return;
          updateField(editingFieldName, updated);
        }}
      />

      <SourceObjectPickerModal
        open={pickerOpen}
        objects={objects}
        publishedMap={datasetMap}
        onSelect={(name) => {
          setPickerOpen(false);
          void selectObject(name);
        }}
        onClose={() => setPickerOpen(false)}
      />
    </div>
  );
}
