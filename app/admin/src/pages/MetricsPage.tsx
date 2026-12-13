import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Filter,
  Plus,
  Save,
  Search,
  Trash2,
} from "lucide-react";
import { api } from "../api";
import type { ConfirmOptions } from "../components/ConfirmModal";
import type { ToastTone } from "../components/Toast";
import {
  METRIC_ID_PATTERN,
  METRIC_OP_LABELS,
  NUMERIC_DATA_TYPE,
  type MetricOp,
  type PublishedDataset,
  type PublishedMetric,
} from "../types";

interface MetricsPageProps {
  datasets: PublishedDataset[];
  metrics: PublishedMetric[];
  onChanged: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onConfirm: (options: ConfirmOptions) => Promise<boolean>;
  onNotify: (message: string, tone?: ToastTone) => void;
}

interface MetricDraft {
  id: string;
  label: string;
  datasetId: string;
  field: string;
  op: MetricOp;
  hasCondition: boolean;
  conditionField: string;
  conditionValue: string;
  description: string;
}

function metricKey(metric: Pick<PublishedMetric, "datasetId" | "id">): string {
  return `${metric.datasetId}::${metric.id}`;
}

function emptyMetricDraft(defaultDatasetId = ""): MetricDraft {
  return {
    id: "",
    label: "",
    datasetId: defaultDatasetId,
    field: "",
    op: "countDistinct",
    hasCondition: false,
    conditionField: "",
    conditionValue: "",
    description: "",
  };
}

function metricToDraft(metric: PublishedMetric): MetricDraft {
  return {
    id: metric.id,
    label: metric.label,
    datasetId: metric.datasetId,
    field: metric.field,
    op: metric.op,
    hasCondition: Boolean(metric.condition),
    conditionField: metric.condition?.field ?? "",
    conditionValue:
      metric.condition?.value !== undefined ? String(metric.condition.value) : "",
    description: metric.description ?? "",
  };
}

export function MetricsPage({
  datasets,
  metrics,
  onChanged,
  onDirtyChange,
  onConfirm,
  onNotify,
}: MetricsPageProps) {
  const [search, setSearch] = useState("");
  const [datasetFilter, setDatasetFilter] = useState("");
  const [selectedKey, setSelectedKey] = useState(""); // "" = create new
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const [draft, setDraft] = useState<MetricDraft>(() => emptyMetricDraft(datasets[0]?.id ?? ""));
  const [baselineHash, setBaselineHash] = useState(() =>
    JSON.stringify(emptyMetricDraft(datasets[0]?.id ?? "")),
  );
  const [saving, setSaving] = useState(false);

  const datasetMap = useMemo(() => new Map(datasets.map((d) => [d.id, d])), [datasets]);
  const selectedMetric = useMemo(
    () => metrics.find((m) => metricKey(m) === selectedKey),
    [metrics, selectedKey],
  );

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== baselineHash,
    [draft, baselineHash],
  );

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (selectedKey && !metrics.some((m) => metricKey(m) === selectedKey)) {
      const first = metrics[0];
      const next = first ? metricToDraft(first) : emptyMetricDraft(datasets[0]?.id ?? "");
      setSelectedKey(first ? metricKey(first) : "");
      setDraft(next);
      setBaselineHash(JSON.stringify(next));
    } else if (!selectedKey && metrics.length > 0 && !isDirty && !draft.id && !draft.label) {
      const first = metrics[0]!;
      const next = metricToDraft(first);
      setSelectedKey(metricKey(first));
      setDraft(next);
      setBaselineHash(JSON.stringify(next));
    }
  }, [metrics, datasets, selectedKey, isDirty, draft.id, draft.label]);

  async function selectMetric(key: string) {
    if (key === selectedKey) {
      setMobileDetailOpen(true);
      return;
    }
    if (isDirty) {
      const proceed = await onConfirm({
        title: "放弃未保存的统计指标？",
        description: "当前表单有未保存更改，切换将丢弃这些修改。",
        confirmLabel: "放弃并切换",
        tone: "warning",
      });
      if (!proceed) return;
    }
    setSelectedKey(key);
    const found = metrics.find((m) => metricKey(m) === key);
    const next = found ? metricToDraft(found) : emptyMetricDraft(datasetFilter || datasets[0]?.id || "");
    setDraft(next);
    setBaselineHash(JSON.stringify(next));
    setMobileDetailOpen(true);
  }

  const filteredMetrics = useMemo(() => {
    const term = search.trim().toLowerCase();
    return metrics.filter((metric) => {
      if (datasetFilter && metric.datasetId !== datasetFilter) return false;
      if (!term) return true;
      const dsLabel = datasetMap.get(metric.datasetId)?.label ?? "";
      return (
        metric.id.toLowerCase().includes(term) ||
        metric.label.toLowerCase().includes(term) ||
        metric.description.toLowerCase().includes(term) ||
        dsLabel.toLowerCase().includes(term)
      );
    });
  }, [metrics, datasetMap, datasetFilter, search]);

  const activeDataset = datasetMap.get(draft.datasetId);
  const selectedField = activeDataset?.fields.find((f) => f.id === draft.field);
  const selectedConditionField = activeDataset?.fields.find(
    (f) => f.id === draft.conditionField,
  );

  const idInvalid = draft.id.trim().length > 0 && !METRIC_ID_PATTERN.test(draft.id.trim());
  const nonNumericAggWarning =
    Boolean(selectedField) &&
    (draft.op === "sum" || draft.op === "avg") &&
    !NUMERIC_DATA_TYPE.test(selectedField!.dataType);

  const formulaPreview = useMemo(() => {
    const dsName = activeDataset?.label ?? "未选择对象";
    const fieldName = selectedField ? `${selectedField.label} (${selectedField.id})` : "未选择字段";
    const opPrefix: Record<MetricOp, string> = {
      countDistinct: `COUNT(DISTINCT ${fieldName})`,
      count: `COUNT(${fieldName})`,
      sum: `SUM(${fieldName})`,
      avg: `AVG(${fieldName})`,
      min: `MIN(${fieldName})`,
      max: `MAX(${fieldName})`,
    };
    const whereClause =
      draft.hasCondition && draft.conditionField && draft.conditionValue.trim()
        ? ` WHERE ${selectedConditionField?.label ?? draft.conditionField} = '${draft.conditionValue.trim()}'`
        : "";
    return `${dsName} · ${opPrefix[draft.op]}${whereClause}`;
  }, [activeDataset, selectedField, draft, selectedConditionField]);

  async function handleSave() {
    const cleanId = draft.id.trim();
    const cleanLabel = draft.label.trim();
    if (!cleanId || !METRIC_ID_PATTERN.test(cleanId)) {
      onNotify("指标标识须以英文字母或下划线开头，可含数字，最长 32 字符。", "error");
      return;
    }
    if (!cleanLabel) {
      onNotify("请填写指标名称。", "error");
      return;
    }
    if (!draft.datasetId || !draft.field) {
      onNotify("请选择所属发布对象和指标字段。", "error");
      return;
    }
    if (nonNumericAggWarning) {
      onNotify("求和与平均仅支持数值类型字段。", "error");
      return;
    }
    if (draft.hasCondition && (!draft.conditionField || !draft.conditionValue.trim())) {
      onNotify("已启用固定条件，请完整选择条件字段并填写原始编码值。", "error");
      return;
    }

    const payload: PublishedMetric = {
      id: cleanId,
      label: cleanLabel,
      datasetId: draft.datasetId,
      field: draft.field,
      op: draft.op,
      description: draft.description.trim(),
      ...(draft.hasCondition && draft.conditionField && draft.conditionValue.trim()
        ? {
            condition: {
              field: draft.conditionField,
              value: draft.conditionValue.trim(),
            },
          }
        : {}),
    };

    setSaving(true);
    try {
      await api.saveMetric(payload);
      await onChanged();
      const key = metricKey(payload);
      setSelectedKey(key);
      const savedDraft = metricToDraft(payload);
      setDraft(savedDraft);
      setBaselineHash(JSON.stringify(savedDraft));
      onNotify(`统计指标「${payload.label}」已保存。`, "success");
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "保存统计指标失败。", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!selectedMetric) return;
    const confirmed = await onConfirm({
      title: `删除统计指标「${selectedMetric.label}」？`,
      description: "删除后，Agent 将不再从目录发现此统一口径指标。",
      confirmLabel: "确认删除",
      tone: "danger",
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      await api.removeMetric(selectedMetric.datasetId, selectedMetric.id);
      await onChanged();
      setSelectedKey("");
      const blank = emptyMetricDraft(datasets[0]?.id ?? "");
      setDraft(blank);
      setBaselineHash(JSON.stringify(blank));
      onNotify(`已删除统计指标「${selectedMetric.label}」。`, "success");
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "删除统计指标失败。", "error");
    } finally {
      setSaving(false);
    }
  }

  const valueLabelPresets = selectedConditionField?.valueLabels
    ? Object.entries(selectedConditionField.valueLabels)
    : [];

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 lg:overflow-hidden">
      {/* Left Master Directory */}
      <section
        aria-label="已登记统计指标列表"
        className={`${
          mobileDetailOpen ? "hidden lg:flex" : "flex"
        } flex-col w-full lg:w-80 shrink-0 bg-surface border-r border-line min-h-0 lg:h-full`}
      >
        <div className="p-4 border-b border-line space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[1rem] font-semibold text-ink">统计指标</h1>
            <button
              type="button"
              onClick={() => void selectMetric("")}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-[0.8125rem] font-medium transition-colors"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>新建</span>
            </button>
          </div>

          <div className="relative">
            <Search
              className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索指标名、标识或口径…"
              aria-label="搜索统计指标"
              className="w-full h-9 rounded-lg border border-line-strong bg-muted-surface/60 pl-9 pr-3 text-[0.8125rem] text-ink placeholder:text-ink-muted/75 focus:bg-surface focus:border-brand focus:outline-none transition-colors"
            />
          </div>

          {datasets.length > 0 && (
            <select
              value={datasetFilter}
              onChange={(event) => setDatasetFilter(event.target.value)}
              aria-label="按发布对象筛选指标"
              className="w-full h-8 rounded-lg border border-line bg-muted-surface/60 px-2.5 text-[0.8125rem] text-ink-secondary focus:bg-surface focus:border-brand focus:outline-none transition-colors"
            >
              <option value="">全部发布对象 ({metrics.length})</option>
              {datasets.map((ds) => (
                <option key={ds.id} value={ds.id}>
                  {ds.label}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto surface-scroll divide-y divide-line/70">
          {filteredMetrics.length === 0 ? (
            <div className="px-5 py-10 text-center text-[0.8125rem] text-ink-muted">
              {metrics.length === 0
                ? "尚未登记统计指标。高频且口径统一的统计可在此沉淀。"
                : "没有匹配的统计指标。"}
            </div>
          ) : (
            filteredMetrics.map((metric) => {
              const key = metricKey(metric);
              const active = key === selectedKey;
              const dsLabel = datasetMap.get(metric.datasetId)?.label ?? metric.datasetId;

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => void selectMetric(key)}
                  className={`w-full text-left px-4 py-3.5 transition-colors border-l-2 space-y-1 ${
                    active
                      ? "bg-brand-soft/65 border-l-brand"
                      : "border-l-transparent hover:bg-muted-surface"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[0.875rem] truncate ${
                        active ? "text-brand font-semibold" : "text-ink font-medium"
                      }`}
                    >
                      {metric.label}
                    </span>
                    <span className="text-[0.75rem] px-1.5 py-0.5 rounded bg-subtle text-ink-secondary font-medium shrink-0">
                      {METRIC_OP_LABELS[metric.op].label}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[0.75rem] text-ink-muted">
                    <span className="truncate">{dsLabel}</span>
                    <span className="font-mono shrink-0">{metric.id}</span>
                  </div>
                  {metric.condition && (
                    <div className="inline-flex items-center gap-1 text-[0.75rem] text-brand font-mono pt-0.5">
                      <Filter className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {metric.condition.field} = {String(metric.condition.value)}
                      </span>
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Right Detail Editor */}
      <section
        aria-label="统计指标配置"
        className={`${
          mobileDetailOpen ? "flex" : "hidden lg:flex"
        } flex-1 min-w-0 min-h-0 flex-col bg-canvas lg:h-full lg:overflow-hidden`}
      >
        {/* Sticky Action Bar */}
        <div className="bg-surface border-b border-line px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDetailOpen(false)}
              aria-label="返回指标列表"
              className="lg:hidden p-1.5 -ml-1 rounded-lg text-ink-secondary hover:bg-subtle transition-colors"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[1.0625rem] font-semibold text-ink truncate">
                  {selectedMetric ? `编辑指标 · ${selectedMetric.label}` : "新建统计指标"}
                </h2>
                {isDirty && (
                  <span className="text-[0.75rem] font-medium px-2 py-0.5 rounded-md bg-amber-soft text-amber">
                    有未保存修改
                  </span>
                )}
              </div>
              <p className="text-[0.8125rem] text-ink-muted mt-0.5">
                为常用业务统计定义标准口径，Agent 可按指标名直接检索并调用。
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {selectedMetric && (
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-danger-border bg-surface text-danger text-[0.8125rem] font-medium hover:bg-danger-soft transition-colors disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>删除指标</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || datasets.length === 0 || idInvalid || nonNumericAggWarning}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-[0.875rem] font-medium transition-colors disabled:opacity-50"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>{saving ? "正在保存…" : "保存指标"}</span>
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto surface-scroll p-4 sm:p-6">
          <div className="max-w-4xl mx-auto space-y-6">
            {datasets.length === 0 && (
              <div className="rounded-xl border border-amber-border bg-amber-soft px-4 py-3 text-[0.8125rem] text-amber flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>请先在“发布对象”中发布至少一个数据对象，再配置统计指标。</span>
              </div>
            )}

            {/* Live Formula Preview */}
            <div className="rounded-xl border border-brand-border bg-brand-soft/40 px-4 py-3 flex items-start gap-3">
              <BarChart3 className="w-4 h-4 text-brand shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-[0.75rem] font-medium text-brand">计算口径预览</div>
                <div className="mt-0.5 font-mono text-[0.8125rem] text-ink break-words">
                  {formulaPreview}
                </div>
              </div>
            </div>

            {/* Metric Definition Card */}
            <section className="rounded-xl border border-line bg-surface overflow-hidden">
              <div className="px-5 py-3.5 border-b border-line bg-muted-surface/50">
                <h3 className="text-[0.9375rem] font-semibold text-ink">指标标识与聚合口径</h3>
              </div>

              <div className="p-5 space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="metric-id" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                      指标标识
                    </label>
                    <input
                      id="metric-id"
                      type="text"
                      maxLength={32}
                      value={draft.id}
                      onChange={(event) => setDraft({ ...draft, id: event.target.value })}
                      placeholder="例如：formal_people"
                      className={`w-full h-10 rounded-lg border bg-surface px-3 font-mono text-[0.875rem] text-ink placeholder:text-ink-muted/70 focus:outline-none transition-colors ${
                        idInvalid
                          ? "border-danger focus:ring-2 focus:ring-danger/15"
                          : "border-line-strong focus:border-brand focus:ring-2 focus:ring-brand/15"
                      }`}
                    />
                    <p
                      className={`mt-1 text-[0.75rem] ${
                        idInvalid ? "text-danger" : "text-ink-muted"
                      }`}
                    >
                      英文字母或下划线开头，可含数字，最长 32 字符。
                    </p>
                  </div>

                  <div>
                    <label htmlFor="metric-label" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                      指标业务名称
                    </label>
                    <input
                      id="metric-label"
                      type="text"
                      maxLength={256}
                      value={draft.label}
                      onChange={(event) => setDraft({ ...draft, label: event.target.value })}
                      placeholder="例如：正式在职人数"
                      className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 text-[0.875rem] text-ink placeholder:text-ink-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label htmlFor="metric-ds" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                      所属发布对象
                    </label>
                    <select
                      id="metric-ds"
                      value={draft.datasetId}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          datasetId: event.target.value,
                          field: "",
                          conditionField: "",
                          conditionValue: "",
                        })
                      }
                      className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 text-[0.875rem] text-ink focus:border-brand focus:outline-none transition-colors"
                    >
                      <option value="">选择发布对象</option>
                      {datasets.map((ds) => (
                        <option key={ds.id} value={ds.id}>
                          {ds.label} ({ds.id})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="metric-field" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                      统计字段
                    </label>
                    <select
                      id="metric-field"
                      value={draft.field}
                      disabled={!activeDataset}
                      onChange={(event) => setDraft({ ...draft, field: event.target.value })}
                      className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 text-[0.875rem] text-ink focus:border-brand focus:outline-none disabled:opacity-50 transition-colors"
                    >
                      <option value="">选择字段</option>
                      {(activeDataset?.fields ?? []).map((field) => (
                        <option key={field.id} value={field.id}>
                          {field.label} ({field.id} · {field.dataType})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Aggregation Operation */}
                <fieldset className="space-y-2.5">
                  <legend className="text-[0.8125rem] font-medium text-ink">聚合方式</legend>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {(Object.keys(METRIC_OP_LABELS) as MetricOp[]).map((op) => {
                      const info = METRIC_OP_LABELS[op];
                      return (
                        <label
                          key={op}
                          className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                            draft.op === op
                              ? "border-brand bg-brand-soft/45"
                              : "border-line hover:border-line-strong bg-surface"
                          }`}
                        >
                          <input
                            type="radio"
                            name="metric-op"
                            value={op}
                            checked={draft.op === op}
                            onChange={() => setDraft({ ...draft, op })}
                            className="accent-brand"
                          />
                          <div className="min-w-0">
                            <div className="text-[0.875rem] font-medium text-ink">{info.label}</div>
                            <div className="font-mono text-[0.75rem] text-ink-muted truncate">
                              {info.sql}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>

                  {nonNumericAggWarning && selectedField && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-soft px-3.5 py-2.5 text-[0.8125rem] text-danger"
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        字段 <span className="font-mono font-semibold">{selectedField.id}</span>{" "}
                        的类型为 <span className="font-mono">{selectedField.dataType}</span>，求和与平均仅支持数值类型字段。
                      </span>
                    </div>
                  )}
                </fieldset>

                {/* Optional Fixed Condition */}
                <div className="pt-4 border-t border-line space-y-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[0.875rem] font-semibold text-ink">固定筛选条件（可选）</div>
                      <p className="text-[0.8125rem] text-ink-muted mt-0.5">
                        限定指标仅对满足某原始编码等值条件的记录聚合，例如人员类别 = 01。
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={draft.hasCondition}
                      aria-label="启用固定筛选条件"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          hasCondition: !prev.hasCondition,
                          ...(prev.hasCondition
                            ? { conditionField: "", conditionValue: "" }
                            : {}),
                        }))
                      }
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        draft.hasCondition ? "bg-brand" : "bg-line-strong"
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                          draft.hasCondition ? "translate-x-4.5" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>

                  {draft.hasCondition && (
                    <div className="rounded-xl border border-line bg-muted-surface/55 p-4 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label
                            htmlFor="metric-cond-field"
                            className="block text-[0.8125rem] font-medium text-ink mb-1.5"
                          >
                            条件字段
                          </label>
                          <select
                            id="metric-cond-field"
                            value={draft.conditionField}
                            disabled={!activeDataset}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                conditionField: event.target.value,
                                conditionValue: "",
                              })
                            }
                            className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 text-[0.875rem] text-ink focus:border-brand focus:outline-none disabled:opacity-50"
                          >
                            <option value="">选择字段</option>
                            {(activeDataset?.fields ?? []).map((field) => (
                              <option key={field.id} value={field.id}>
                                {field.label} ({field.id})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="metric-cond-val"
                            className="block text-[0.8125rem] font-medium text-ink mb-1.5"
                          >
                            等于原始值
                          </label>
                          <input
                            id="metric-cond-val"
                            type="text"
                            maxLength={256}
                            value={draft.conditionValue}
                            onChange={(event) =>
                              setDraft({ ...draft, conditionValue: event.target.value })
                            }
                            placeholder="例如 01，保留前导零"
                            className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 font-mono text-[0.875rem] text-ink placeholder:text-ink-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none"
                          />
                        </div>
                      </div>

                      {valueLabelPresets.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[0.75rem] text-ink-muted">
                            快速填入该字段已配置的编码映射（点击自动填入原始编码）：
                          </div>
                          <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto surface-scroll pr-1">
                            {valueLabelPresets.map(([code, name]) => (
                              <button
                                key={code}
                                type="button"
                                onClick={() => setDraft({ ...draft, conditionValue: code })}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[0.75rem] transition-colors ${
                                  draft.conditionValue === code
                                    ? "border-brand bg-brand-soft text-brand font-semibold"
                                    : "border-line-strong bg-surface text-ink-secondary hover:border-brand"
                                }`}
                              >
                                <span className="font-mono">{code}</span>
                                <span>{name}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Business Description */}
                <div>
                  <label htmlFor="metric-desc" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                    业务口径说明
                  </label>
                  <textarea
                    id="metric-desc"
                    rows={3}
                    maxLength={2000}
                    value={draft.description}
                    onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                    placeholder="例如：当前在职视图中，人员类别为正式的在岗员工按工号去重统计。"
                    className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[0.875rem] text-ink placeholder:text-ink-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
                  />
                  <p className="mt-1 text-[0.75rem] text-ink-muted">
                    使用者须同时具备统计字段与固定条件字段的查看权限才能调用该指标。
                  </p>
                </div>
              </div>
            </section>
          </div>
        </div>
      </section>
    </div>
  );
}
