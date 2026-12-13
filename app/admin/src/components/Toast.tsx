import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

export type ToastTone = "success" | "error" | "info";

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}

const TONE_CLASSES: Record<ToastTone, string> = {
  success: "bg-surface border-success-border text-ink shadow-md",
  error: "bg-danger-soft border-danger-border text-danger shadow-md",
  info: "bg-surface border-brand-border text-ink shadow-md",
};

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2.5rem)] pointer-events-none"
      role="region"
      aria-label="系统通知"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.tone === "error" ? "alert" : "status"}
          aria-live={toast.tone === "error" ? "assertive" : "polite"}
          className={`animate-toast pointer-events-auto flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-[0.875rem] ${TONE_CLASSES[toast.tone]}`}
        >
          {toast.tone === "success" && (
            <CheckCircle2 className="w-4 h-4 text-success shrink-0 mt-0.5" aria-hidden="true" />
          )}
          {toast.tone === "error" && (
            <AlertCircle className="w-4 h-4 text-danger shrink-0 mt-0.5" aria-hidden="true" />
          )}
          {toast.tone === "info" && (
            <Info className="w-4 h-4 text-ink-muted shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <span className="flex-1 leading-snug break-words">{toast.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="关闭通知"
            className="text-ink-muted hover:text-ink transition-colors p-0.5 -mr-1 rounded"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
