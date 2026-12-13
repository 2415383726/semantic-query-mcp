import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Database, Eye, Search, Table2, X } from "lucide-react";
import type { DatabaseObject, PublishedDataset } from "../types";

interface SourceObjectPickerModalProps {
  open: boolean;
  objects: DatabaseObject[];
  publishedMap: Map<string, PublishedDataset>;
  onSelect: (objectName: string) => void;
  onClose: () => void;
}

const INITIAL_LIMIT = 50;
const SMALL_SCHEMA_THRESHOLD = 30;

export function SourceObjectPickerModal({
  open,
  objects,
  publishedMap,
  onSelect,
  onClose,
}: SourceObjectPickerModalProps) {
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "view" | "table">("all");
  const [onlyUnpublished, setOnlyUnpublished] = useState(true);
  const [limit, setLimit] = useState(INITIAL_LIMIT);
  const [activeIndex, setActiveIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const deferredQuery = useDeferredValue(query);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setKindFilter("all");
    setOnlyUnpublished(true);
    setLimit(INITIAL_LIMIT);
    setActiveIndex(0);
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  const tokens = useMemo(
    () =>
      deferredQuery
        .trim()
        .toLowerCase()
        .split(/\s+/u)
        .filter(Boolean),
    [deferredQuery],
  );

  const isLargeCatalog = objects.length > SMALL_SCHEMA_THRESHOLD;
  const requiresQuery = isLargeCatalog && tokens.length === 0;

  const matched = useMemo(() => {
    if (!open || requiresQuery) return [] as { obj: DatabaseObject; pub?: PublishedDataset; score: number }[];

    const results: { obj: DatabaseObject; pub?: PublishedDataset; score: number }[] = [];
    for (const obj of objects) {
      if (kindFilter !== "all" && obj.kind !== kindFilter) continue;
      const pub = publishedMap.get(obj.name);
      if (onlyUnpublished && pub) continue;

      if (tokens.length === 0) {
        results.push({ obj, pub, score: 0 });
        continue;
      }

      const nameLower = obj.name.toLowerCase();
      const descLower = obj.description.toLowerCase();
      const labelLower = pub?.label.toLowerCase() ?? "";

      let allMatch = true;
      let score = 0;
      for (const token of tokens) {
        if (nameLower === token) {
          score += 100;
        } else if (nameLower.startsWith(token)) {
          score += 60;
        } else if (nameLower.includes(token)) {
          score += 35;
        } else if (labelLower.includes(token)) {
          score += 25;
        } else if (descLower.includes(token)) {
          score += 15;
        } else {
          allMatch = false;
          break;
        }
      }

      if (allMatch) {
        results.push({ obj, pub, score });
      }
    }

    if (tokens.length > 0) {
      results.sort((a, b) => b.score - a.score || a.obj.name.localeCompare(b.obj.name));
    }
    return results;
  }, [open, requiresQuery, objects, kindFilter, onlyUnpublished, publishedMap, tokens]);

  const visible = useMemo(() => matched.slice(0, limit), [matched, limit]);

  useEffect(() => {
    setActiveIndex(0);
    setLimit(INITIAL_LIMIT);
  }, [deferredQuery, kindFilter, onlyUnpublished]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowDown" && visible.length > 0) {
        event.preventDefault();
        setActiveIndex((prev) => Math.min(visible.length - 1, prev + 1));
      } else if (event.key === "ArrowUp" && visible.length > 0) {
        event.preventDefault();
        setActiveIndex((prev) => Math.max(0, prev - 1));
      } else if (event.key === "Enter" && visible.length > 0) {
        const chosen = visible[activeIndex];
        if (chosen) {
          event.preventDefault();
          onSelect(chosen.obj.name);
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, visible, activeIndex, onSelect, onClose]);

  if (!open) return null;

  const unpublishedTotal = objects.length - publishedMap.size;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[8vh] px-4 pb-6 bg-[#0b1f38]/50 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="picker-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="animate-modal w-full max-w-2xl rounded-2xl border border-line bg-surface shadow-2xl overflow-hidden flex flex-col max-h-[82vh]">
        {/* Header & Search Input */}
        <div className="px-5 pt-5 pb-4 border-b border-line space-y-3.5 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="picker-modal-title" className="text-[1rem] font-semibold text-ink">
                检索并发布达梦表或视图
              </h2>
              <p className="mt-0.5 text-[0.8125rem] text-ink-muted tabular-nums">
                当前业务 Schema 共 {objects.length.toLocaleString()} 个源对象（待发布{" "}
                {unpublishedTotal.toLocaleString()} 个），支持按表名或中文注释精准检索。
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭检索框"
              className="p-1.5 -mt-1 -mr-1 rounded-lg text-ink-muted hover:text-ink hover:bg-subtle transition-colors"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="relative">
            <Search
              className="w-4 h-4 text-brand absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="输入表名、视图名或注释关键词（支持空格组合，如 V_HR 在职）…"
              aria-label="搜索达梦表或视图"
              className="w-full h-11 rounded-xl border border-brand-border bg-muted-surface/50 pl-10 pr-4 text-[0.875rem] text-ink placeholder:text-ink-muted/75 focus:bg-surface focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg border border-line bg-muted-surface p-0.5 text-[0.8125rem]">
              {(
                [
                  ["all", "全部类型"],
                  ["view", "仅视图"],
                  ["table", "仅数据表"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setKindFilter(key)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    kindFilter === key
                      ? "bg-surface text-brand shadow-xs"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-2 text-[0.8125rem] text-ink-secondary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyUnpublished}
                onChange={(event) => setOnlyUnpublished(event.target.checked)}
                className="h-4 w-4 accent-brand rounded"
              />
              <span>仅看未发布对象</span>
            </label>
          </div>
        </div>

        {/* Scrollable Results Area */}
        <div className="flex-1 min-h-0 overflow-y-auto surface-scroll">
          {objects.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <Database className="w-8 h-8 text-ink-muted/50 mx-auto" aria-hidden="true" />
              <p className="mt-3 text-[0.875rem] font-medium text-ink">未读取到达梦表或视图</p>
              <p className="mt-1 text-[0.8125rem] text-ink-muted">
                请确认业务 Schema 配置及只读账号已授予 SELECT 权限。
              </p>
            </div>
          ) : requiresQuery ? (
            <div className="px-6 py-14 text-center space-y-2">
              <Search className="w-8 h-8 text-brand/60 mx-auto" aria-hidden="true" />
              <p className="text-[0.9375rem] font-medium text-ink">
                输入关键词开始检索
              </p>
              <p className="text-[0.8125rem] text-ink-muted max-w-md mx-auto leading-relaxed">
                为避免一次展开 {objects.length.toLocaleString()} 张源表造成干扰，请直接输入表名片段（如{" "}
                <span className="font-mono text-ink">V_HR_</span>、
                <span className="font-mono text-ink">ROSTER</span>）或中文注释关键词，选中后即可配置字段并发布。
              </p>
            </div>
          ) : visible.length === 0 ? (
            <div className="px-6 py-14 text-center space-y-1.5">
              <p className="text-[0.875rem] font-medium text-ink">没有匹配的达梦表或视图</p>
              <p className="text-[0.8125rem] text-ink-muted">
                {onlyUnpublished
                  ? "可尝试更换关键词，或取消勾选“仅看未发布对象”以检索已发布的表。"
                  : "请尝试缩短关键词或切换类型筛选。"}
              </p>
            </div>
          ) : (
            <>
              <div className="px-5 py-2 bg-muted-surface/70 border-b border-line flex items-center justify-between text-[0.75rem] text-ink-muted tabular-nums sticky top-0 z-10">
                <span>
                  匹配到 {matched.length.toLocaleString()} 个对象
                  {matched.length > visible.length
                    ? `，当前展示前 ${visible.length} 项（请补充关键词进一步缩小范围）`
                    : ""}
                </span>
                <span className="hidden sm:inline">↑↓ 选择 · Enter 打开</span>
              </div>

              <ul className="divide-y divide-line/80" role="listbox" aria-label="匹配的源对象">
                {visible.map(({ obj, pub }, index) => {
                  const highlighted = index === activeIndex;
                  return (
                    <li key={obj.name} role="option" aria-selected={highlighted}>
                      <button
                        type="button"
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => onSelect(obj.name)}
                        className={`w-full text-left px-5 py-3 transition-colors flex items-start justify-between gap-3 ${
                          highlighted ? "bg-brand-soft/75" : "hover:bg-muted-surface"
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          {obj.kind === "view" ? (
                            <Eye
                              className={`w-4 h-4 shrink-0 mt-0.5 ${
                                highlighted ? "text-brand" : "text-ink-muted"
                              }`}
                              aria-hidden="true"
                            />
                          ) : (
                            <Table2
                              className={`w-4 h-4 shrink-0 mt-0.5 ${
                                highlighted ? "text-brand" : "text-ink-muted"
                              }`}
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`font-mono text-[0.875rem] font-semibold truncate ${
                                  highlighted ? "text-brand" : "text-ink"
                                }`}
                              >
                                {obj.name}
                              </span>
                              <span className="text-[0.75rem] px-1.5 py-0.2 rounded bg-subtle text-ink-secondary">
                                {obj.kind === "view" ? "视图" : "数据表"}
                              </span>
                              {pub && (
                                <span className="inline-flex items-center gap-1 text-[0.75rem] font-medium text-success bg-success-soft px-1.5 py-0.2 rounded">
                                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                  <span>已发布 · {pub.label}</span>
                                </span>
                              )}
                            </div>
                            {obj.description && (
                              <p className="mt-1 text-[0.8125rem] text-ink-muted line-clamp-1">
                                {obj.description}
                              </p>
                            )}
                          </div>
                        </div>

                        <span className="text-[0.8125rem] font-medium text-brand shrink-0 self-center">
                          {pub ? "编辑 →" : "选用 →"}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {matched.length > visible.length && (
                <div className="p-3.5 text-center border-t border-line bg-muted-surface/40">
                  <button
                    type="button"
                    onClick={() => setLimit((prev) => prev + 50)}
                    className="px-4 py-1.5 rounded-lg border border-line-strong bg-surface text-[0.8125rem] font-medium text-ink-secondary hover:text-brand hover:border-brand transition-colors"
                  >
                    继续加载 50 条（剩余 {(matched.length - visible.length).toLocaleString()} 条）
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
