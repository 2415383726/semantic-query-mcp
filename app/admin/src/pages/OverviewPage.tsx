import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Database,
  Eye,
  Globe,
  Lock,
  Plus,
  Search,
  ShieldCheck,
  Table2,
} from "lucide-react";
import { useMemo, useState } from "react";
import type {
  DatabaseObject,
  NavSection,
  PublishedDataset,
  PublishedMetric,
  PublishedRelation,
  RoleSummary,
} from "../types";

interface OverviewPageProps {
  objects: DatabaseObject[];
  datasets: PublishedDataset[];
  roles: RoleSummary[];
  relations: PublishedRelation[];
  metrics: PublishedMetric[];
  onNavigate: (section: NavSection) => void;
  onInspectDataset: (datasetId: string) => void;
  onStartPublishNew: () => void;
}

export function OverviewPage({
  objects,
  datasets,
  roles,
  relations,
  metrics,
  onNavigate,
  onInspectDataset,
  onStartPublishNew,
}: OverviewPageProps) {
  const [publishedSearch, setPublishedSearch] = useState("");

  const departmentDatasets = datasets.filter((item) => item.scope === "department");
  const sharedDatasets = datasets.filter((item) => item.scope === "shared");
  const totalPublishedFields = datasets.reduce((sum, item) => sum + item.fields.length, 0);

  const objectKindMap = useMemo(() => new Map(objects.map((item) => [item.name, item.kind])), [objects]);
  const metricCountByDataset = useMemo(() => {
    const map = new Map<string, number>();
    for (const metric of metrics) {
      map.set(metric.datasetId, (map.get(metric.datasetId) ?? 0) + 1);
    }
    return map;
  }, [metrics]);

  const filteredPublished = useMemo(() => {
    const term = publishedSearch.trim().toLowerCase();
    if (!term) return datasets;
    return datasets.filter(
      (ds) =>
        ds.label.toLowerCase().includes(term) ||
        ds.name.toLowerCase().includes(term) ||
        ds.description.toLowerCase().includes(term),
    );
  }, [datasets, publishedSearch]);

  const missingSortKey = datasets.filter((item) => item.sortFields.length === 0);
  const missingPersonField = datasets.filter(
    (item) => item.grainType === "person" && !item.personField,
  );

  const workflowSteps: {
    step: string;
    title: string;
    summary: string;
    section: NavSection;
    done: boolean;
  }[] = [
    {
      step: "1",
      title: "检索并发布达梦表或视图",
      summary: "按名称或注释定位源表，勾选开放字段，设定按部门授权或共享码表与分页键。",
      section: "publications",
      done: datasets.length > 0,
    },
    {
      step: "2",
      title: "配置角色表列权限",
      summary: "按角色授予业务对象的可见字段，多角色权限自动取并集。",
      section: "roles",
      done: roles.length > 0 && departmentDatasets.length > 0,
    },
    {
      step: "3",
      title: "登记多表联查关系",
      summary: "声明主侧与关联对象的匹配字段、连接方式和记录对应关系。",
      section: "relationships",
      done: relations.length > 0,
    },
    {
      step: "4",
      title: "沉淀常用统计指标",
      summary: "为高频统计定义统一口径与可选固定条件，便于 Agent 直接按名调用。",
      section: "metrics",
      done: metrics.length > 0,
    },
  ];

  return (
    <div className="flex-1 min-h-0 overflow-y-auto surface-scroll">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 py-6 sm:py-8 space-y-6">
        {/* Page Header */}
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-[1.375rem] font-semibold tracking-[-0.025em] text-ink">
              发布目录总览
            </h1>
            <p className="mt-1 text-[0.875rem] text-ink-muted">
              聚焦已发布的 HR 数据对象、角色表列权限、多表联查与统一统计口径。
            </p>
          </div>
          <button
            type="button"
            onClick={onStartPublishNew}
            className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-[0.875rem] font-medium transition-colors shrink-0 shadow-xs"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>检索并发布新表</span>
          </button>
        </header>

        {/* Key Metrics Strip */}
        <section
          aria-label="目录运行概况"
          className="rounded-xl border border-line bg-line grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden shadow-[0_1px_2px_rgba(14,27,42,0.03)]"
        >
          <button
            type="button"
            onClick={() => onNavigate("publications")}
            className="min-w-0 text-left p-5 bg-surface hover:bg-muted-surface/90 transition-colors focus-visible:z-10"
          >
            <div className="flex items-center justify-between gap-2 text-ink-muted">
              <span className="text-[0.8125rem] font-medium truncate">已发布对象</span>
              <Database className="w-4 h-4 text-brand shrink-0" aria-hidden="true" />
            </div>
            <div className="mt-2.5 flex items-baseline gap-2 tabular-nums">
              <span className="text-[1.625rem] font-semibold tracking-[-0.03em] text-ink leading-none">
                {datasets.length}
              </span>
              <span className="text-[0.8125rem] text-ink-muted whitespace-nowrap">个对象</span>
            </div>
            <p className="mt-2 text-[0.8125rem] text-ink-muted tabular-nums">
              按部门 {departmentDatasets.length} · 共享码表 {sharedDatasets.length}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("publications")}
            className="min-w-0 text-left p-5 bg-surface hover:bg-muted-surface/90 transition-colors focus-visible:z-10"
          >
            <div className="flex items-center justify-between gap-2 text-ink-muted">
              <span className="text-[0.8125rem] font-medium truncate">已开放字段</span>
              <Table2 className="w-4 h-4 text-brand shrink-0" aria-hidden="true" />
            </div>
            <div className="mt-2.5 flex items-baseline gap-2 tabular-nums">
              <span className="text-[1.625rem] font-semibold tracking-[-0.03em] text-ink leading-none">
                {totalPublishedFields}
              </span>
              <span className="text-[0.8125rem] text-ink-muted whitespace-nowrap">列</span>
            </div>
            <p className="mt-2 text-[0.8125rem] text-ink-muted">
              查询、联查与导出共用同一份可见范围
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("roles")}
            className="min-w-0 text-left p-5 bg-surface hover:bg-muted-surface/90 transition-colors focus-visible:z-10"
          >
            <div className="flex items-center justify-between gap-2 text-ink-muted">
              <span className="text-[0.8125rem] font-medium truncate">达梦同步角色</span>
              <ShieldCheck className="w-4 h-4 text-brand shrink-0" aria-hidden="true" />
            </div>
            <div className="mt-2.5 flex items-baseline gap-2 tabular-nums">
              <span className="text-[1.625rem] font-semibold tracking-[-0.03em] text-ink leading-none">
                {roles.length}
              </span>
              <span className="text-[0.8125rem] text-ink-muted whitespace-nowrap">个角色</span>
            </div>
            <p className="mt-2 text-[0.8125rem] text-ink-muted">
              来源于达梦员工角色权限视图
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("relationships")}
            className="min-w-0 text-left p-5 bg-surface hover:bg-muted-surface/90 transition-colors focus-visible:z-10"
          >
            <div className="flex items-center justify-between gap-2 text-ink-muted">
              <span className="text-[0.8125rem] font-medium truncate">联查与统计口径</span>
              <BarChart3 className="w-4 h-4 text-brand shrink-0" aria-hidden="true" />
            </div>
            <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 tabular-nums">
              <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
                <span className="text-[1.625rem] font-semibold tracking-[-0.03em] text-ink leading-none">
                  {relations.length}
                </span>
                <span className="text-[0.8125rem] text-ink-muted">关系</span>
              </span>
              <span className="text-line-strong">·</span>
              <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
                <span className="text-[1.625rem] font-semibold tracking-[-0.03em] text-ink leading-none">
                  {metrics.length}
                </span>
                <span className="text-[0.8125rem] text-ink-muted">指标</span>
              </span>
            </div>
            <p className="mt-2 text-[0.8125rem] text-ink-muted">
              支持复合键联查与固定条件指标
            </p>
          </button>
        </section>

        {/* Main 2-column Asymmetric Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Published Datasets Directory */}
          <section className="lg:col-span-7 rounded-xl border border-line bg-surface overflow-hidden shadow-[0_1px_2px_rgba(14,27,42,0.03)]">
            <div className="px-5 py-4 border-b border-line flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[1rem] font-semibold text-ink">已发布对象</h2>
                <p className="text-[0.8125rem] text-ink-muted mt-0.5">
                  仅展示已开放至目录的表与视图，点击可直接维护字段与口径。
                </p>
              </div>
              <button
                type="button"
                onClick={onStartPublishNew}
                className="text-[0.8125rem] font-medium text-brand hover:text-brand-hover transition-colors shrink-0"
              >
                + 检索源表
              </button>
            </div>

            {datasets.length > 5 && (
              <div className="px-5 py-2.5 border-b border-line bg-muted-surface/50">
                <div className="relative">
                  <Search
                    className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={publishedSearch}
                    onChange={(event) => setPublishedSearch(event.target.value)}
                    placeholder="快速筛选已发布对象…"
                    aria-label="筛选已发布对象"
                    className="w-full h-9 rounded-lg border border-line-strong bg-surface pl-9 pr-3 text-[0.8125rem] text-ink placeholder:text-ink-muted/75 focus:border-brand focus:outline-none transition-colors"
                  />
                </div>
              </div>
            )}

            {datasets.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <Database className="w-8 h-8 text-ink-muted/60 mx-auto" aria-hidden="true" />
                <p className="mt-3 text-[0.9375rem] font-medium text-ink">尚未发布任何数据对象</p>
                <p className="mt-1 text-[0.8125rem] text-ink-muted max-w-sm mx-auto">
                  当前业务 Schema 可检索 {objects.length.toLocaleString()} 个达梦表与视图。通过关键词检索目标表即可配置可见字段并发布。
                </p>
                <button
                  type="button"
                  onClick={onStartPublishNew}
                  className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand hover:bg-brand-hover text-white text-[0.875rem] font-medium transition-colors"
                >
                  <Search className="w-4 h-4" aria-hidden="true" />
                  <span>检索并发布首个对象</span>
                </button>
              </div>
            ) : filteredPublished.length === 0 ? (
              <div className="px-6 py-10 text-center text-[0.8125rem] text-ink-muted">
                没有匹配的已发布对象。
              </div>
            ) : (
              <ul className="divide-y divide-line max-h-[460px] overflow-y-auto surface-scroll">
                {filteredPublished.map((dataset) => {
                  const kind = objectKindMap.get(dataset.name) ?? "table";
                  const metricCount = metricCountByDataset.get(dataset.id) ?? 0;
                  return (
                    <li key={dataset.id}>
                      <button
                        type="button"
                        onClick={() => onInspectDataset(dataset.id)}
                        className="w-full text-left px-5 py-3.5 hover:bg-muted-surface transition-colors flex items-start justify-between gap-4 group"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            {kind === "view" ? (
                              <Eye className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
                            ) : (
                              <Table2 className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
                            )}
                            <span className="text-[0.875rem] font-semibold text-ink group-hover:text-brand transition-colors">
                              {dataset.label}
                            </span>
                            <span className="font-mono text-[0.8125rem] text-ink-muted truncate">
                              {dataset.name}
                            </span>
                          </div>
                          {dataset.description && (
                            <p className="mt-1 text-[0.8125rem] text-ink-muted line-clamp-1 pl-6">
                              {dataset.description}
                            </p>
                          )}
                        </div>
                        <div className="shrink-0 flex flex-col items-end gap-1">
                          <span
                            className={`inline-flex items-center gap-1 text-[0.8125rem] font-medium px-2 py-0.5 rounded-md ${
                              dataset.scope === "shared"
                                ? "bg-amber-soft text-amber"
                                : "bg-brand-soft text-brand"
                            }`}
                          >
                            {dataset.scope === "shared" ? (
                              <Globe className="w-3 h-3" aria-hidden="true" />
                            ) : (
                              <Lock className="w-3 h-3" aria-hidden="true" />
                            )}
                            <span>{dataset.scope === "shared" ? "共享码表" : "按部门授权"}</span>
                          </span>
                          <span className="text-[0.8125rem] text-ink-muted tabular-nums">
                            {dataset.fields.length} 字段
                            {metricCount > 0 ? ` · ${metricCount} 指标` : ""}
                            {dataset.sortFields.length > 0 ? ` · ${dataset.sortFields.length} 分页键` : ""}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Right Column: Health Checks + Governance Workflow */}
          <div className="lg:col-span-5 space-y-6">
            {/* Live Configuration Health */}
            <section className="rounded-xl border border-line bg-surface overflow-hidden shadow-[0_1px_2px_rgba(14,27,42,0.03)]">
              <div className="px-5 py-4 border-b border-line">
                <h2 className="text-[1rem] font-semibold text-ink">目录质量提示</h2>
              </div>
              <div className="p-5 space-y-3">
                {datasets.length === 0 ? (
                  <p className="text-[0.8125rem] text-ink-muted">
                    发布对象后，此处会自动检查分页键、人员标识等配置完整度。
                  </p>
                ) : missingSortKey.length === 0 && missingPersonField.length === 0 ? (
                  <div className="flex items-start gap-2.5 text-[0.875rem] text-success">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <div className="font-medium">基础配置完整</div>
                      <p className="text-[0.8125rem] text-ink-muted mt-0.5">
                        所有已发布对象均已配置分页键，一人一行对象均已指定人员标识。
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    {missingSortKey.length > 0 && (
                      <div className="rounded-lg bg-amber-soft border border-amber-border px-3.5 py-3 space-y-2">
                        <div className="flex items-start gap-2 text-amber font-medium text-[0.8125rem]">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{missingSortKey.length} 个已发布对象未设置分页键</span>
                        </div>
                        <p className="text-[0.8125rem] text-ink-secondary pl-6">
                          缺少稳定且唯一的分页键组合时，明细查询可能仅能查看首屏或直接导出。
                        </p>
                        <div className="pl-6 flex flex-wrap gap-1.5">
                          {missingSortKey.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => onInspectDataset(item.id)}
                              className="text-[0.8125rem] font-medium px-2 py-0.5 rounded bg-surface border border-amber-border text-ink hover:border-brand transition-colors"
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {missingPersonField.length > 0 && (
                      <div className="rounded-lg bg-muted-surface border border-line px-3.5 py-3 space-y-2">
                        <div className="flex items-start gap-2 text-ink font-medium text-[0.8125rem]">
                          <AlertTriangle className="w-4 h-4 text-amber shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{missingPersonField.length} 个“一人一行”对象未指定人员标识</span>
                        </div>
                        <p className="text-[0.8125rem] text-ink-muted pl-6">
                          指定工号等稳定标识后，Agent 可自动生成去重人数统计示例。
                        </p>
                        <div className="pl-6 flex flex-wrap gap-1.5">
                          {missingPersonField.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => onInspectDataset(item.id)}
                              className="text-[0.8125rem] font-medium px-2 py-0.5 rounded bg-surface border border-line-strong text-ink hover:border-brand transition-colors"
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </section>

            {/* Standard Onboarding Sequence */}
            <section className="rounded-xl border border-line bg-surface overflow-hidden shadow-[0_1px_2px_rgba(14,27,42,0.03)]">
              <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-2">
                <h2 className="text-[1rem] font-semibold text-ink">配置流程</h2>
                <span className="text-[0.8125rem] text-ink-muted">新增表无需重启服务</span>
              </div>
              <ol className="divide-y divide-line">
                {workflowSteps.map((item) => (
                  <li key={item.step}>
                    <button
                      type="button"
                      onClick={() => onNavigate(item.section)}
                      className="w-full text-left px-5 py-3.5 hover:bg-muted-surface transition-colors flex items-start gap-3 group"
                    >
                      <span
                        className={`w-6 h-6 rounded-full text-[0.8125rem] font-semibold tabular-nums flex items-center justify-center shrink-0 mt-0.5 ${
                          item.done
                            ? "bg-brand-soft text-brand"
                            : "bg-subtle text-ink-muted"
                        }`}
                      >
                        {item.step}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[0.875rem] font-medium text-ink group-hover:text-brand transition-colors">
                            {item.title}
                          </span>
                          <ArrowRight
                            className="w-3.5 h-3.5 text-ink-muted group-hover:text-brand group-hover:translate-x-0.5 transition-transform"
                            aria-hidden="true"
                          />
                        </div>
                        <p className="mt-0.5 text-[0.8125rem] text-ink-muted leading-snug">
                          {item.summary}
                        </p>
                      </div>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
