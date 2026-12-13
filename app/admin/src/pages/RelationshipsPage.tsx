import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  GitBranch,
  Plus,
  Save,
  Search,
  Trash2,
} from "lucide-react";
import { api } from "../api";
import type { ConfirmOptions } from "../components/ConfirmModal";
import type { ToastTone } from "../components/Toast";
import {
  CARDINALITY_LABELS,
  RELATION_KIND_LABELS,
  type PublishedDataset,
  type PublishedRelation,
  type RelationCardinality,
  type RelationKeyPair,
  type RelationKind,
} from "../types";

interface RelationshipsPageProps {
  datasets: PublishedDataset[];
  relations: PublishedRelation[];
  onChanged: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onConfirm: (options: ConfirmOptions) => Promise<boolean>;
  onNotify: (message: string, tone?: ToastTone) => void;
}

interface RelationDraft {
  id: string;
  label: string;
  fromDataset: string;
  fromField: string;
  toDataset: string;
  toField: string;
  extraKeys: RelationKeyPair[];
  kind: RelationKind;
  cardinality: RelationCardinality;
}

function emptyRelationDraft(): RelationDraft {
  return {
    id: "",
    label: "",
    fromDataset: "",
    fromField: "",
    toDataset: "",
    toField: "",
    extraKeys: [],
    kind: "inner",
    cardinality: "one-to-many",
  };
}

function relationToDraft(relation: PublishedRelation): RelationDraft {
  return {
    id: relation.id,
    label: relation.label,
    fromDataset: relation.fromDataset,
    fromField: relation.fromField,
    toDataset: relation.toDataset,
    toField: relation.toField,
    extraKeys: relation.extraKeys ? relation.extraKeys.map((k) => ({ ...k })) : [],
    kind: relation.kind,
    cardinality: relation.cardinality,
  };
}

function TopologyGraph({
  datasets,
  relations,
  selectedId,
  onSelect,
}: {
  datasets: PublishedDataset[];
  relations: PublishedRelation[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const datasetMap = useMemo(() => new Map(datasets.map((d) => [d.id, d])), [datasets]);

  const layout = useMemo(() => {
    const involvedIds = Array.from(
      new Set(relations.flatMap((r) => [r.fromDataset, r.toDataset])),
    );
    if (involvedIds.length === 0) return null;

    const width = 760;
    const boxW = 186;
    const boxH = 50;
    const height = Math.max(228, Math.min(310, 148 + involvedIds.length * 28));
    const cx = width / 2;
    const cy = height / 2;
    const rx = involvedIds.length === 2 ? 235 : 250;
    const ry = involvedIds.length <= 2 ? 0 : Math.min(82, height / 2 - 42);

    const nodes = involvedIds.map((id, idx) => {
      let x = cx;
      let y = cy;
      if (involvedIds.length === 2) {
        x = idx === 0 ? cx - rx : cx + rx;
        y = cy;
      } else {
        const angle = (Math.PI * 2 * idx) / involvedIds.length - Math.PI / 2;
        x = cx + rx * Math.cos(angle);
        y = cy + ry * Math.sin(angle);
      }
      const ds = datasetMap.get(id);
      return { id, label: ds?.label ?? id, x, y };
    });

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    function boxAnchor(origin: { x: number; y: number }, target: { x: number; y: number }) {
      const dx = target.x - origin.x;
      const dy = target.y - origin.y;
      if (dx === 0 && dy === 0) return origin;
      const hw = boxW / 2 + 4;
      const hh = boxH / 2 + 4;
      const scale = Math.min(
        dx !== 0 ? hw / Math.abs(dx) : Infinity,
        dy !== 0 ? hh / Math.abs(dy) : Infinity,
      );
      return { x: origin.x + dx * scale, y: origin.y + dy * scale };
    }

    const edges = relations
      .map((rel, index) => {
        const fromNode = nodeMap.get(rel.fromDataset);
        const toNode = nodeMap.get(rel.toDataset);
        if (!fromNode || !toNode) return null;
        const samePair = relations.filter(
          (other) =>
            (other.fromDataset === rel.fromDataset && other.toDataset === rel.toDataset) ||
            (other.fromDataset === rel.toDataset && other.toDataset === rel.fromDataset),
        );
        const pairIdx = samePair.findIndex((other) => other.id === rel.id);
        const offset = samePair.length > 1 ? (pairIdx - (samePair.length - 1) / 2) * 38 : 0;
        const from = boxAnchor(fromNode, toNode);
        const to = boxAnchor(toNode, fromNode);
        const mx = (from.x + to.x) / 2;
        const my = (from.y + to.y) / 2 + offset;
        return { rel, from, to, mx, my, index };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    return { width, height, boxW, boxH, nodes, edges };
  }, [datasets, datasetMap, relations]);

  if (!layout) return null;

  return (
    <div className="rounded-xl border border-line bg-surface overflow-hidden">
      <div className="px-5 py-3 border-b border-line bg-muted-surface/50 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 text-[0.875rem] font-semibold text-ink">
          <GitBranch className="w-4 h-4 text-brand" aria-hidden="true" />
          <span>已登记联查拓扑</span>
        </div>
        <span className="text-[0.75rem] text-ink-muted">
          点击连线标签可快速切换编辑 · 实线双向内联查 / 虚线单向保留主侧
        </span>
      </div>
      <div className="p-3 overflow-x-auto surface-scroll">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="w-full min-w-[580px] max-h-[280px] block"
          role="img"
          aria-label="发布对象联查关系拓扑图"
        >
          <defs>
            <marker
              id="arrow-active"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#0b5cad" />
            </marker>
            <marker
              id="arrow-idle"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#899eb5" />
            </marker>
          </defs>

          {layout.edges.map(({ rel, from, to, mx, my }) => {
            const active = rel.id === selectedId;
            const pathD = `M ${from.x} ${from.y} Q ${mx} ${my} ${to.x} ${to.y}`;
            const labelText = `${CARDINALITY_LABELS[rel.cardinality].short} · ${rel.label}`;
            const clipped = labelText.length > 18 ? `${labelText.slice(0, 17)}…` : labelText;
            const pillWidth = Math.min(204, Math.max(96, clipped.length * 10 + 18));

            return (
              <g
                key={rel.id}
                onClick={() => onSelect(rel.id)}
                className="cursor-pointer"
              >
                <path
                  d={pathD}
                  fill="none"
                  stroke={active ? "#0b5cad" : "#97abc1"}
                  strokeWidth={active ? 2.25 : 1.5}
                  strokeDasharray={rel.kind === "left" ? "5 4" : undefined}
                  markerEnd={active ? "url(#arrow-active)" : "url(#arrow-idle)"}
                  markerStart={
                    rel.kind === "inner"
                      ? active
                        ? "url(#arrow-active)"
                        : "url(#arrow-idle)"
                      : undefined
                  }
                />
                <rect
                  x={mx - pillWidth / 2}
                  y={my - 12}
                  width={pillWidth}
                  height={24}
                  rx={6}
                  fill={active ? "#eaf3fc" : "#ffffff"}
                  stroke={active ? "#0b5cad" : "#bccad9"}
                  strokeWidth={active ? 1.5 : 1}
                />
                <text
                  x={mx}
                  y={my + 4}
                  textAnchor="middle"
                  fontSize="11.5"
                  fontWeight={active ? "600" : "500"}
                  fill={active ? "#0b5cad" : "#344960"}
                >
                  {clipped}
                </text>
              </g>
            );
          })}

          {layout.nodes.map((node) => {
            const { boxW, boxH } = layout;
            const highlighted =
              selectedId &&
              relations.some(
                (r) =>
                  r.id === selectedId &&
                  (r.fromDataset === node.id || r.toDataset === node.id),
              );
            return (
              <g key={node.id}>
                <rect
                  x={node.x - boxW / 2}
                  y={node.y - boxH / 2}
                  width={boxW}
                  height={boxH}
                  rx={9}
                  fill="#ffffff"
                  stroke={highlighted ? "#0b5cad" : "#bccad9"}
                  strokeWidth={highlighted ? 1.8 : 1.2}
                />
                <text
                  x={node.x}
                  y={node.y - 4}
                  textAnchor="middle"
                  fontSize="12.5"
                  fontWeight="600"
                  fill="#0e1b2a"
                >
                  {node.label.length > 13 ? `${node.label.slice(0, 12)}…` : node.label}
                </text>
                <text
                  x={node.x}
                  y={node.y + 14}
                  textAnchor="middle"
                  fontSize="10.5"
                  fill="#51677f"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {node.id.length > 22 ? `${node.id.slice(0, 21)}…` : node.id}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function RelationshipsPage({
  datasets,
  relations,
  onChanged,
  onDirtyChange,
  onConfirm,
  onNotify,
}: RelationshipsPageProps) {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string>(""); // "" means creating new
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const [draft, setDraft] = useState<RelationDraft>(emptyRelationDraft);
  const [baselineHash, setBaselineHash] = useState(() => JSON.stringify(emptyRelationDraft()));
  const [saving, setSaving] = useState(false);

  const datasetMap = useMemo(() => new Map(datasets.map((d) => [d.id, d])), [datasets]);
  const selectedRelation = useMemo(
    () => relations.find((r) => r.id === selectedId),
    [relations, selectedId],
  );

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== baselineHash,
    [draft, baselineHash],
  );

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  // Initial sync when relations load
  useEffect(() => {
    if (selectedId && !relations.some((r) => r.id === selectedId)) {
      const next = relations[0] ? relationToDraft(relations[0]) : emptyRelationDraft();
      setSelectedId(relations[0]?.id ?? "");
      setDraft(next);
      setBaselineHash(JSON.stringify(next));
    } else if (!selectedId && relations.length > 0 && !isDirty && !draft.id && !draft.label) {
      const first = relations[0]!;
      const next = relationToDraft(first);
      setSelectedId(first.id);
      setDraft(next);
      setBaselineHash(JSON.stringify(next));
    }
  }, [relations, selectedId, isDirty, draft.id, draft.label]);

  async function selectRelation(id: string) {
    if (id === selectedId) {
      setMobileDetailOpen(true);
      return;
    }
    if (isDirty) {
      const proceed = await onConfirm({
        title: "放弃未保存的联查关系？",
        description: "当前表单有未保存修改，切换将丢弃这些更改。",
        confirmLabel: "放弃并切换",
        tone: "warning",
      });
      if (!proceed) return;
    }
    setSelectedId(id);
    const found = relations.find((r) => r.id === id);
    const next = found ? relationToDraft(found) : emptyRelationDraft();
    setDraft(next);
    setBaselineHash(JSON.stringify(next));
    setMobileDetailOpen(true);
  }

  const filteredRelations = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return relations;
    return relations.filter((rel) => {
      const fromLabel = datasetMap.get(rel.fromDataset)?.label ?? "";
      const toLabel = datasetMap.get(rel.toDataset)?.label ?? "";
      return (
        rel.id.toLowerCase().includes(term) ||
        rel.label.toLowerCase().includes(term) ||
        rel.fromDataset.toLowerCase().includes(term) ||
        rel.toDataset.toLowerCase().includes(term) ||
        fromLabel.toLowerCase().includes(term) ||
        toLabel.toLowerCase().includes(term)
      );
    });
  }, [relations, datasetMap, search]);

  const fromDatasetObj = datasetMap.get(draft.fromDataset);
  const toDatasetObj = datasetMap.get(draft.toDataset);
  const sameDatasetError =
    Boolean(draft.fromDataset) &&
    Boolean(draft.toDataset) &&
    draft.fromDataset === draft.toDataset;

  const duplicateKeysError = useMemo(() => {
    const pairs = [
      { fromField: draft.fromField, toField: draft.toField },
      ...draft.extraKeys,
    ].filter((p) => p.fromField && p.toField);
    const unique = new Set(pairs.map((p) => `${p.fromField}::${p.toField}`));
    return unique.size !== pairs.length;
  }, [draft.fromField, draft.toField, draft.extraKeys]);

  function handleDatasetChange(side: "fromDataset" | "toDataset", nextDatasetId: string) {
    setDraft((prev) => ({
      ...prev,
      [side]: nextDatasetId,
      ...(side === "fromDataset" ? { fromField: "" } : { toField: "" }),
      extraKeys: [],
    }));
  }

  function addExtraKey() {
    if (draft.extraKeys.length >= 7) {
      onNotify("每条联查关系最多配置 8 对匹配字段。", "error");
      return;
    }
    setDraft((prev) => ({
      ...prev,
      extraKeys: [...prev.extraKeys, { fromField: "", toField: "" }],
    }));
  }

  async function handleSave() {
    if (!draft.id.trim() || !draft.label.trim()) {
      onNotify("请填写关系标识和关系名称。", "error");
      return;
    }
    if (!draft.fromDataset || !draft.fromField || !draft.toDataset || !draft.toField) {
      onNotify("请选择完整的主侧与关联对象及匹配字段。", "error");
      return;
    }
    if (sameDatasetError) {
      onNotify("联查关系需要两个不同的发布对象。", "error");
      return;
    }
    if (draft.extraKeys.some((pair) => !pair.fromField || !pair.toField)) {
      onNotify("请完整选择每一对附加匹配字段，或移除空白行。", "error");
      return;
    }
    if (duplicateKeysError) {
      onNotify("匹配字段对存在重复，请去重后再保存。", "error");
      return;
    }

    const payload: PublishedRelation = {
      id: draft.id.trim(),
      label: draft.label.trim(),
      fromDataset: draft.fromDataset,
      fromField: draft.fromField,
      toDataset: draft.toDataset,
      toField: draft.toField,
      kind: draft.kind,
      cardinality: draft.cardinality,
      ...(draft.extraKeys.length > 0 ? { extraKeys: draft.extraKeys } : {}),
    };

    setSaving(true);
    try {
      await api.saveRelation(payload);
      await onChanged();
      setSelectedId(payload.id);
      const savedDraft = relationToDraft(payload);
      setDraft(savedDraft);
      setBaselineHash(JSON.stringify(savedDraft));
      onNotify(`联查关系「${payload.label}」已保存。`, "success");
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "保存联查关系失败。", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!selectedRelation) return;
    const confirmed = await onConfirm({
      title: `删除联查关系「${selectedRelation.label}」？`,
      description: "删除后，引用该关系的查询和联查路径将失效，需要重新配置。",
      confirmLabel: "确认删除",
      tone: "danger",
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      await api.removeRelation(selectedRelation.id);
      await onChanged();
      setSelectedId("");
      const blank = emptyRelationDraft();
      setDraft(blank);
      setBaselineHash(JSON.stringify(blank));
      onNotify(`已删除联查关系「${selectedRelation.label}」。`, "success");
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "删除联查关系失败。", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 lg:overflow-hidden">
      {/* Left Master List */}
      <section
        aria-label="已登记联查关系列表"
        className={`${
          mobileDetailOpen ? "hidden lg:flex" : "flex"
        } flex-col w-full lg:w-80 shrink-0 bg-surface border-r border-line min-h-0 lg:h-full`}
      >
        <div className="p-4 border-b border-line space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[1rem] font-semibold text-ink">联查关系</h1>
            <button
              type="button"
              onClick={() => void selectRelation("")}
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
              placeholder="搜索关系名、标识或对象…"
              aria-label="搜索联查关系"
              className="w-full h-9 rounded-lg border border-line-strong bg-muted-surface/60 pl-9 pr-3 text-[0.8125rem] text-ink placeholder:text-ink-muted/75 focus:bg-surface focus:border-brand focus:outline-none transition-colors"
            />
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto surface-scroll divide-y divide-line/70">
          {filteredRelations.length === 0 ? (
            <div className="px-5 py-10 text-center text-[0.8125rem] text-ink-muted">
              {relations.length === 0
                ? "尚未登记联查关系。点击右上角“新建”配置跨表关联。"
                : "没有匹配的联查关系。"}
            </div>
          ) : (
            filteredRelations.map((rel) => {
              const active = rel.id === selectedId;
              const fromName = datasetMap.get(rel.fromDataset)?.label ?? rel.fromDataset;
              const toName = datasetMap.get(rel.toDataset)?.label ?? rel.toDataset;
              const keyCount = 1 + (rel.extraKeys?.length ?? 0);

              return (
                <button
                  key={rel.id}
                  type="button"
                  onClick={() => void selectRelation(rel.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors border-l-2 space-y-1.5 ${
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
                      {rel.label}
                    </span>
                    <span className="text-[0.75rem] font-mono px-1.5 py-0.5 rounded bg-subtle text-ink-secondary shrink-0">
                      {CARDINALITY_LABELS[rel.cardinality].short}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[0.75rem] text-ink-secondary">
                    <span className="truncate">{fromName}</span>
                    {rel.kind === "inner" ? (
                      <ArrowLeftRight className="w-3.5 h-3.5 text-brand shrink-0" aria-hidden="true" />
                    ) : (
                      <ArrowRight className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                    )}
                    <span className="truncate">{toName}</span>
                  </div>
                  <div className="flex items-center justify-between text-[0.75rem] text-ink-muted">
                    <span className="font-mono truncate">{rel.id}</span>
                    <span className="shrink-0 tabular-nums">
                      {RELATION_KIND_LABELS[rel.kind]} · {keyCount} 对键
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Right Detail Workspace */}
      <section
        aria-label="联查关系配置"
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
              aria-label="返回关系列表"
              className="lg:hidden p-1.5 -ml-1 rounded-lg text-ink-secondary hover:bg-subtle transition-colors"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[1.0625rem] font-semibold text-ink truncate">
                  {selectedRelation ? `编辑关系 · ${selectedRelation.label}` : "新建联查关系"}
                </h2>
                {isDirty && (
                  <span className="text-[0.75rem] font-medium px-2 py-0.5 rounded-md bg-amber-soft text-amber">
                    有未保存修改
                  </span>
                )}
              </div>
              <p className="text-[0.8125rem] text-ink-muted mt-0.5">
                声明两个已发布对象之间的匹配条件，一次查询最多串联 3 条登记关系。
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {selectedRelation && (
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-danger-border bg-surface text-danger text-[0.8125rem] font-medium hover:bg-danger-soft transition-colors disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>删除关系</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || datasets.length < 2 || sameDatasetError || duplicateKeysError}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-[0.875rem] font-medium transition-colors disabled:opacity-50"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>{saving ? "正在保存…" : "保存关系"}</span>
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto surface-scroll p-4 sm:p-6">
          <div className="max-w-4xl mx-auto space-y-6">
            {datasets.length < 2 && (
              <div className="rounded-xl border border-amber-border bg-amber-soft px-4 py-3 text-[0.8125rem] text-amber flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>至少需要发布 2 个数据对象，才能配置多表联查关系。</span>
              </div>
            )}

            {/* SVG Topology Diagram */}
            {relations.length > 0 && (
              <TopologyGraph
                datasets={datasets}
                relations={relations}
                selectedId={selectedId}
                onSelect={(id) => void selectRelation(id)}
              />
            )}

            {/* Main Relation Form */}
            <section className="rounded-xl border border-line bg-surface overflow-hidden">
              <div className="px-5 py-3.5 border-b border-line bg-muted-surface/50">
                <h3 className="text-[0.9375rem] font-semibold text-ink">关系定义与匹配字段</h3>
              </div>

              <div className="p-5 space-y-6">
                {/* ID & Label */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="rel-id" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                      关系标识
                    </label>
                    <input
                      id="rel-id"
                      type="text"
                      maxLength={128}
                      value={draft.id}
                      onChange={(event) => setDraft({ ...draft, id: event.target.value })}
                      placeholder="例如：roster_jobs"
                      className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 font-mono text-[0.875rem] text-ink placeholder:text-ink-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label htmlFor="rel-label" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                      关系业务名称
                    </label>
                    <input
                      id="rel-label"
                      type="text"
                      maxLength={256}
                      value={draft.label}
                      onChange={(event) => setDraft({ ...draft, label: event.target.value })}
                      placeholder="例如：名册关联本部门任职"
                      className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 text-[0.875rem] text-ink placeholder:text-ink-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
                    />
                  </div>
                </div>

                {/* Endpoint Mapper */}
                <div className="rounded-xl border border-line bg-muted-surface/55 p-4 space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-end">
                    <div className="space-y-3">
                      <div>
                        <label htmlFor="rel-from-ds" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                          主侧对象
                        </label>
                        <select
                          id="rel-from-ds"
                          value={draft.fromDataset}
                          onChange={(event) =>
                            handleDatasetChange("fromDataset", event.target.value)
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
                        <label htmlFor="rel-from-field" className="block text-[0.8125rem] font-medium text-ink-secondary mb-1.5">
                          主侧匹配字段
                        </label>
                        <select
                          id="rel-from-field"
                          value={draft.fromField}
                          disabled={!fromDatasetObj}
                          onChange={(event) => setDraft({ ...draft, fromField: event.target.value })}
                          className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 text-[0.875rem] text-ink focus:border-brand focus:outline-none disabled:opacity-50 transition-colors"
                        >
                          <option value="">选择字段</option>
                          {(fromDatasetObj?.fields ?? []).map((field) => (
                            <option key={field.id} value={field.id}>
                              {field.label} ({field.id})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="hidden md:flex flex-col items-center justify-center pb-2.5 text-brand">
                      {draft.kind === "inner" ? (
                        <ArrowLeftRight className="w-5 h-5" aria-hidden="true" />
                      ) : (
                        <ArrowRight className="w-5 h-5" aria-hidden="true" />
                      )}
                      <span className="mt-1 font-mono text-[0.75rem] font-semibold">
                        {CARDINALITY_LABELS[draft.cardinality].short}
                      </span>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <label htmlFor="rel-to-ds" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
                          关联对象
                        </label>
                        <select
                          id="rel-to-ds"
                          value={draft.toDataset}
                          onChange={(event) => handleDatasetChange("toDataset", event.target.value)}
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
                        <label htmlFor="rel-to-field" className="block text-[0.8125rem] font-medium text-ink-secondary mb-1.5">
                          关联匹配字段
                        </label>
                        <select
                          id="rel-to-field"
                          value={draft.toField}
                          disabled={!toDatasetObj}
                          onChange={(event) => setDraft({ ...draft, toField: event.target.value })}
                          className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 text-[0.875rem] text-ink focus:border-brand focus:outline-none disabled:opacity-50 transition-colors"
                        >
                          <option value="">选择字段</option>
                          {(toDatasetObj?.fields ?? []).map((field) => (
                            <option key={field.id} value={field.id}>
                              {field.label} ({field.id})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  {sameDatasetError && (
                    <div
                      role="alert"
                      className="flex items-center gap-2 rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-[0.8125rem] text-danger"
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>主侧对象与关联对象不能相同。</span>
                    </div>
                  )}

                  {/* Composite Extra Keys */}
                  <div className="pt-3 border-t border-line space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[0.8125rem] font-medium text-ink-secondary">
                        附加匹配字段（复合键，所有键同时相等才匹配）
                      </span>
                      <button
                        type="button"
                        disabled={!fromDatasetObj || !toDatasetObj || draft.extraKeys.length >= 7}
                        onClick={addExtraKey}
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-line-strong bg-surface text-[0.75rem] font-medium text-ink-secondary hover:text-brand hover:border-brand transition-colors disabled:opacity-45"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>添加匹配字段 ({draft.extraKeys.length + 1}/8)</span>
                      </button>
                    </div>

                    {draft.extraKeys.map((pair, idx) => (
                      <div
                        key={idx}
                        className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr_auto] gap-2 items-center"
                      >
                        <select
                          value={pair.fromField}
                          aria-label={`主侧附加字段 ${idx + 1}`}
                          onChange={(event) => {
                            const next = [...draft.extraKeys];
                            next[idx] = { ...pair, fromField: event.target.value };
                            setDraft({ ...draft, extraKeys: next });
                          }}
                          className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-[0.8125rem] text-ink focus:border-brand focus:outline-none"
                        >
                          <option value="">选择主侧字段</option>
                          {(fromDatasetObj?.fields ?? []).map((field) => (
                            <option key={field.id} value={field.id}>
                              {field.label} ({field.id})
                            </option>
                          ))}
                        </select>
                        <span className="text-center font-mono text-ink-muted text-[0.8125rem]">=</span>
                        <select
                          value={pair.toField}
                          aria-label={`关联侧附加字段 ${idx + 1}`}
                          onChange={(event) => {
                            const next = [...draft.extraKeys];
                            next[idx] = { ...pair, toField: event.target.value };
                            setDraft({ ...draft, extraKeys: next });
                          }}
                          className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-[0.8125rem] text-ink focus:border-brand focus:outline-none"
                        >
                          <option value="">选择关联字段</option>
                          {(toDatasetObj?.fields ?? []).map((field) => (
                            <option key={field.id} value={field.id}>
                              {field.label} ({field.id})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              extraKeys: draft.extraKeys.filter((_, i) => i !== idx),
                            })
                          }
                          aria-label={`移除第 ${idx + 1} 对附加字段`}
                          className="h-9 w-9 flex items-center justify-center rounded-lg text-ink-muted hover:text-danger hover:bg-danger-soft transition-colors"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    ))}

                    {duplicateKeysError && (
                      <p role="alert" className="text-[0.8125rem] text-danger">
                        存在重复的匹配字段对，请检查主侧与关联侧字段组合。
                      </p>
                    )}
                  </div>
                </div>

                {/* Join Kind */}
                <fieldset className="space-y-2.5">
                  <legend className="text-[0.8125rem] font-medium text-ink">连接方式</legend>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(
                      [
                        [
                          "inner",
                          "内联查 (INNER JOIN)",
                          "仅保留两侧均有匹配的记录，允许 Agent 正向与反向使用。",
                        ],
                        [
                          "left",
                          "保留主侧记录 (LEFT JOIN)",
                          "保留主侧全部记录（即使关联侧无记录），仅支持主侧向关联侧使用。",
                        ],
                      ] as const
                    ).map(([value, title, desc]) => (
                      <label
                        key={value}
                        className={`flex items-start gap-3 rounded-lg border p-3.5 cursor-pointer transition-colors ${
                          draft.kind === value
                            ? "border-brand bg-brand-soft/45"
                            : "border-line hover:border-line-strong bg-surface"
                        }`}
                      >
                        <input
                          type="radio"
                          name="relation-kind"
                          value={value}
                          checked={draft.kind === value}
                          onChange={() => setDraft({ ...draft, kind: value })}
                          className="mt-1 accent-brand"
                        />
                        <div>
                          <div className="text-[0.875rem] font-semibold text-ink">{title}</div>
                          <p className="mt-0.5 text-[0.8125rem] text-ink-muted leading-snug">{desc}</p>
                        </div>
                      </label>
                    ))}
                  </div>
                </fieldset>

                {/* Cardinality */}
                <fieldset className="space-y-2.5">
                  <legend className="text-[0.8125rem] font-medium text-ink">
                    记录对应关系（主侧 → 关联侧）
                  </legend>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {(Object.keys(CARDINALITY_LABELS) as RelationCardinality[]).map((value) => {
                      const info = CARDINALITY_LABELS[value];
                      return (
                        <label
                          key={value}
                          className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${
                            draft.cardinality === value
                              ? "border-brand bg-brand-soft/45"
                              : "border-line hover:border-line-strong bg-surface"
                          }`}
                        >
                          <input
                            type="radio"
                            name="relation-cardinality"
                            value={value}
                            checked={draft.cardinality === value}
                            onChange={() => setDraft({ ...draft, cardinality: value })}
                            className="mt-1 accent-brand"
                          />
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[0.8125rem] font-semibold text-brand">
                                {info.short}
                              </span>
                              <span className="text-[0.875rem] font-semibold text-ink">
                                {info.label}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[0.75rem] text-ink-muted leading-snug">
                              {info.hint}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </div>
            </section>
          </div>
        </div>
      </section>
    </div>
  );
}
