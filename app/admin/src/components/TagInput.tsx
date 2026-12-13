import { useState, type KeyboardEvent } from "react";
import { X } from "lucide-react";

interface TagInputProps {
  id?: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
  maxItems?: number;
  maxLength?: number;
}

export function TagInput({
  id,
  values,
  onChange,
  placeholder = "输入后按回车或逗号添加",
  disabled = false,
  maxItems = 20,
  maxLength = 128,
}: TagInputProps) {
  const [draft, setDraft] = useState("");

  function commit(raw: string) {
    const pieces = raw
      .split(/[,，、]/u)
      .map((item) => item.trim().slice(0, maxLength))
      .filter(Boolean);
    if (pieces.length === 0) {
      setDraft("");
      return;
    }
    const merged = [...values];
    for (const piece of pieces) {
      if (merged.length >= maxItems) break;
      if (!merged.includes(piece)) merged.push(piece);
    }
    onChange(merged);
    setDraft("");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === "," || event.key === "，") {
      event.preventDefault();
      commit(draft);
    } else if (event.key === "Backspace" && draft === "" && values.length > 0) {
      onChange(values.slice(0, -1));
    }
  }

  function remove(target: string) {
    onChange(values.filter((item) => item !== target));
  }

  return (
    <div
      className={`min-h-10 w-full rounded-lg border px-2.5 py-1.5 flex flex-wrap items-center gap-1.5 transition-colors ${
        disabled
          ? "bg-muted-surface border-line opacity-65 cursor-not-allowed"
          : "bg-surface border-line-strong focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/15"
      }`}
    >
      {values.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center gap-1 rounded-md bg-subtle px-2 py-0.5 text-[0.8125rem] text-ink font-medium"
        >
          <span>{tag}</span>
          {!disabled && (
            <button
              type="button"
              onClick={() => remove(tag)}
              aria-label={`移除别名 ${tag}`}
              className="text-ink-muted hover:text-ink transition-colors rounded p-0.5"
            >
              <X className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
        </span>
      ))}
      <input
        id={id}
        type="text"
        value={draft}
        disabled={disabled || values.length >= maxItems}
        onChange={(event) => {
          const next = event.target.value;
          if (/[,，、]/u.test(next)) {
            commit(next);
          } else {
            setDraft(next);
          }
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          if (draft.trim()) commit(draft);
        }}
        placeholder={values.length === 0 ? placeholder : values.length >= maxItems ? `已达上限 ${maxItems} 项` : "继续添加…"}
        className="flex-1 min-w-[7rem] bg-transparent border-0 p-0.5 text-[0.875rem] text-ink placeholder:text-ink-muted/75 focus:outline-none"
      />
    </div>
  );
}
