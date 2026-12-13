import { useEffect, useState } from "react";
import { AlertCircle, Plus, Trash2 } from "lucide-react";
import { Drawer } from "../components/Drawer";
import { TagInput } from "../components/TagInput";

export interface FieldDraft {
  name: string;
  dataType: string;
  sourceDescription: string;
  active: boolean;
  label: string;
  descriptionOverride: string;
  filterValues: boolean;
  aliases: string[];
  businessType: string;
  unit: string;
  valueLabels: { key: string; label: string }[];
}

interface FieldDrawerProps {
  field: FieldDraft | null;
  onClose: () => void;
  onSave: (updated: Pick<FieldDraft, "aliases" | "businessType" | "unit" | "valueLabels">) => void;
}

export function FieldDrawer({ field, onClose, onSave }: FieldDrawerProps) {
  const [aliases, setAliases] = useState<string[]>([]);
  const [businessType, setBusinessType] = useState("");
  const [unit, setUnit] = useState("");
  const [pairs, setPairs] = useState<{ key: string; label: string }[]>([]);
  const [mappingMode, setMappingMode] = useState<"rows" | "bulk">("rows");
  const [bulkText, setBulkText] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!field) return;
    setAliases(field.aliases);
    setBusinessType(field.businessType);
    setUnit(field.unit);
    setPairs(field.valueLabels.map((item) => ({ ...item })));
    setBulkText(field.valueLabels.map((item) => `${item.key}=${item.label}`).join("\n"));
    setMappingMode("rows");
    setError("");
  }, [field]);

  if (!field) return null;

  function parseBulk(text: string): { pairs?: { key: string; label: string }[]; error?: string } {
    const seen = new Set<string>();
    const parsed: { key: string; label: string }[] = [];
    for (const rawLine of text.split(/\r?\n/u)) {
      const line = rawLine.trim();
      if (!line) continue;
      const idx = line.indexOf("=");
      const key = idx >= 0 ? line.slice(0, idx).trim() : "";
      const label = idx >= 0 ? line.slice(idx + 1).trim() : "";
      if (idx < 1 || !key || !label) {
        return { error: `格式错误：“${line}” 须为 “原始编码=显示名称”。` };
      }
      if (seen.has(key)) {
        return { error: `原始编码 “${key}” 重复。` };
      }
      if (parsed.length >= 200) {
        return { error: "编码映射最多配置 200 项。" };
      }
      seen.add(key);
      parsed.push({ key, label });
    }
    return { pairs: parsed };
  }

  function switchMode(next: "rows" | "bulk") {
    setError("");
    if (next === "bulk") {
      setBulkText(
        pairs
          .filter((item) => item.key.trim() || item.label.trim())
          .map((item) => `${item.key}=${item.label}`)
          .join("\n"),
      );
      setMappingMode("bulk");
    } else {
      const result = parseBulk(bulkText);
      if (result.error) {
        setError(result.error);
        return;
      }
      setPairs(result.pairs ?? []);
      setMappingMode("rows");
    }
  }

  function handleApply() {
    setError("");
    let finalPairs: { key: string; label: string }[] = [];
    if (mappingMode === "bulk") {
      const result = parseBulk(bulkText);
      if (result.error) {
        setError(result.error);
        return;
      }
      finalPairs = result.pairs ?? [];
    } else {
      const seen = new Set<string>();
      for (const item of pairs) {
        const k = item.key.trim();
        const v = item.label.trim();
        if (!k && !v) continue;
        if (!k || !v) {
          setError("请将每一行编码映射的原始编码和显示名称填写完整，或移除空白行。");
          return;
        }
        if (seen.has(k)) {
          setError(`原始编码 “${k}” 重复，请保留唯一项。`);
          return;
        }
        if (finalPairs.length >= 200) {
          setError("编码映射最多配置 200 项。");
          return;
        }
        seen.add(k);
        finalPairs.push({ key: k, label: v });
      }
    }

    onSave({
      aliases,
      businessType: businessType.trim(),
      unit: unit.trim(),
      valueLabels: finalPairs,
    });
    onClose();
  }

  return (
    <Drawer
      open={Boolean(field)}
      title={`字段业务配置 · ${field.label || field.name}`}
      subtitle={`${field.name} · ${field.dataType}`}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-line-strong bg-surface text-ink-secondary text-[0.875rem] font-medium hover:bg-subtle transition-colors"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="px-4 py-2 rounded-lg bg-brand hover:bg-brand-hover text-white text-[0.875rem] font-medium transition-colors"
          >
            应用到字段
          </button>
        </>
      }
    >
      <div className="space-y-6">
        {field.sourceDescription && (
          <div className="rounded-lg bg-muted-surface border border-line px-3.5 py-2.5 text-[0.8125rem] text-ink-secondary">
            <span className="font-medium text-ink">达梦原注释：</span>
            <span>{field.sourceDescription}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-soft px-3.5 py-2.5 text-[0.8125rem] text-danger"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {/* Aliases */}
        <div>
          <label htmlFor="field-drawer-aliases" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
            字段业务别名
          </label>
          <TagInput
            id="field-drawer-aliases"
            values={aliases}
            onChange={setAliases}
            placeholder="例如：员工姓名、在岗姓名（回车或逗号添加）"
          />
          <p className="mt-1.5 text-[0.8125rem] text-ink-muted">
            员工用日常词提问时，Agent 会结合别名匹配当前字段。最多 20 项。
          </p>
        </div>

        {/* Business Type & Unit */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="field-drawer-btype" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
              业务类型
            </label>
            <input
              id="field-drawer-btype"
              type="text"
              maxLength={64}
              value={businessType}
              onChange={(event) => setBusinessType(event.target.value)}
              placeholder="例如：人员编码、入职日期"
              className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 text-[0.875rem] text-ink placeholder:text-ink-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
            />
          </div>
          <div>
            <label htmlFor="field-drawer-unit" className="block text-[0.8125rem] font-medium text-ink mb-1.5">
              计量单位
            </label>
            <input
              id="field-drawer-unit"
              type="text"
              maxLength={32}
              value={unit}
              onChange={(event) => setUnit(event.target.value)}
              placeholder="例如：人、元、年"
              className="w-full h-10 rounded-lg border border-line-strong bg-surface px-3 text-[0.875rem] text-ink placeholder:text-ink-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
            />
          </div>
        </div>
        <p className="-mt-3 text-[0.8125rem] text-ink-muted">
          计量单位仅用于解释口径和展示提示，不会自动换算数据库中的原始数值。
        </p>

        {/* Value Labels Mapping */}
        <div className="pt-4 border-t border-line space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-[0.875rem] font-semibold text-ink">编码名称映射</h3>
              <p className="text-[0.8125rem] text-ink-muted mt-0.5">
                将数据库原始编码（保留前导零）映射为业务名称，便于按中文筛选。
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-line bg-muted-surface p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => switchMode("rows")}
                className={`px-2.5 py-1 rounded-md text-[0.75rem] font-medium transition-colors ${
                  mappingMode === "rows"
                    ? "bg-surface text-ink shadow-xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                逐行编辑
              </button>
              <button
                type="button"
                onClick={() => switchMode("bulk")}
                className={`px-2.5 py-1 rounded-md text-[0.75rem] font-medium transition-colors ${
                  mappingMode === "bulk"
                    ? "bg-surface text-ink shadow-xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                批量文本
              </button>
            </div>
          </div>

          {mappingMode === "rows" ? (
            <div className="space-y-2">
              {pairs.length === 0 ? (
                <div className="rounded-lg border border-dashed border-line-strong bg-muted-surface/60 px-4 py-5 text-center">
                  <p className="text-[0.8125rem] text-ink-muted">
                    尚未配置编码映射，例如 <span className="font-mono text-ink">01</span> → 正式
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="grid grid-cols-[1fr_1fr_auto] gap-2 px-0.5 text-[0.75rem] font-medium text-ink-muted">
                    <span>原始编码</span>
                    <span>业务名称</span>
                    <span className="w-8" />
                  </div>
                  <div className="max-h-[320px] overflow-y-auto surface-scroll pr-1 space-y-2">
                    {pairs.map((pair, index) => (
                      <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
                        <input
                          type="text"
                          maxLength={256}
                          value={pair.key}
                          onChange={(event) => {
                            const next = [...pairs];
                            next[index] = { ...pair, key: event.target.value };
                            setPairs(next);
                          }}
                          placeholder="01"
                          aria-label={`第 ${index + 1} 项原始编码`}
                          className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 font-mono text-[0.8125rem] text-ink placeholder:text-ink-muted/60 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
                        />
                        <input
                          type="text"
                          maxLength={256}
                          value={pair.label}
                          onChange={(event) => {
                            const next = [...pairs];
                            next[index] = { ...pair, label: event.target.value };
                            setPairs(next);
                          }}
                          placeholder="正式"
                          aria-label={`第 ${index + 1} 项业务名称`}
                          className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-[0.8125rem] text-ink placeholder:text-ink-muted/60 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => setPairs(pairs.filter((_, i) => i !== index))}
                          aria-label="删除该编码映射"
                          className="w-8 h-9 flex items-center justify-center rounded-lg text-ink-muted hover:text-danger hover:bg-danger-soft transition-colors"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={pairs.length >= 200}
                onClick={() => setPairs([...pairs, { key: "", label: "" }])}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line-strong bg-surface text-[0.8125rem] font-medium text-ink-secondary hover:text-brand hover:border-brand transition-colors disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>添加编码项</span>
                <span className="text-ink-muted tabular-nums">({pairs.length}/200)</span>
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              <textarea
                rows={7}
                value={bulkText}
                onChange={(event) => setBulkText(event.target.value)}
                placeholder={"01=正式\n02=合同\n03=劳务派遣"}
                className="w-full rounded-lg border border-line-strong bg-surface p-3 font-mono text-[0.8125rem] text-ink placeholder:text-ink-muted/60 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
              />
              <p className="text-[0.75rem] text-ink-muted">
                每行一项，使用等号分隔，如 <span className="font-mono">01=正式</span>。
              </p>
            </div>
          )}
        </div>
      </div>
    </Drawer>
  );
}
