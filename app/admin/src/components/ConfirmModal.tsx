import { useEffect } from "react";
import { AlertTriangle, ShieldAlert, X } from "lucide-react";

export interface ConfirmOptions {
  title: string;
  description: string;
  details?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "warning" | "primary";
}

interface ConfirmModalProps {
  options: ConfirmOptions | null;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({ options, busy = false, onConfirm, onCancel }: ConfirmModalProps) {
  useEffect(() => {
    if (!options) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [options, busy, onCancel]);

  if (!options) return null;

  const tone = options.tone ?? "primary";
  const confirmButtonClass =
    tone === "danger"
      ? "bg-danger hover:bg-danger-hover text-white"
      : tone === "warning"
        ? "bg-amber hover:bg-[#854d0e] text-white"
        : "bg-brand hover:bg-brand-hover text-white";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0b1f38]/45 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div className="animate-modal w-full max-w-md rounded-xl border border-line bg-surface shadow-xl overflow-hidden">
        <div className="flex items-start gap-3.5 px-5 pt-5 pb-4">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              tone === "danger"
                ? "bg-danger-soft text-danger"
                : tone === "warning"
                  ? "bg-amber-soft text-amber"
                  : "bg-brand-soft text-brand"
            }`}
          >
            {tone === "danger" ? (
              <ShieldAlert className="w-5 h-5" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <h2 id="confirm-modal-title" className="text-[1rem] font-semibold text-ink leading-snug">
              {options.title}
            </h2>
            <p className="mt-1.5 text-[0.875rem] text-ink-secondary leading-relaxed">
              {options.description}
            </p>
            {options.details && options.details.length > 0 && (
              <ul className="mt-3 space-y-1.5 rounded-lg bg-muted-surface border border-line px-3.5 py-2.5 text-[0.8125rem] text-ink-secondary">
                {options.details.map((item) => (
                  <li key={item} className="leading-snug">
                    {item}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="关闭对话框"
            className="text-ink-muted hover:text-ink transition-colors p-1 -mt-1 -mr-1 rounded"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex items-center justify-end gap-2.5 px-5 py-3.5 bg-muted-surface border-t border-line">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="px-3.5 py-2 rounded-lg border border-line-strong bg-surface text-ink-secondary text-[0.875rem] font-medium hover:bg-subtle transition-colors disabled:opacity-50"
          >
            {options.cancelLabel ?? "取消"}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`px-4 py-2 rounded-lg text-[0.875rem] font-medium transition-colors disabled:opacity-50 ${confirmButtonClass}`}
          >
            {busy ? "处理中…" : (options.confirmLabel ?? "确认")}
          </button>
        </div>
      </div>
    </div>
  );
}
