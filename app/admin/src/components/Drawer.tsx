import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";

interface DrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}

export function Drawer({ open, title, subtitle, onClose, footer, children }: DrawerProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-[#0b1f38]/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="animate-drawer flex flex-col w-full max-w-lg h-full bg-surface border-l border-line shadow-2xl">
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-line shrink-0">
          <div className="min-w-0">
            <h2 id="drawer-title" className="text-[1rem] font-semibold text-ink truncate">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-[0.8125rem] text-ink-muted font-mono truncate">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭抽屉"
            className="p-1.5 -mr-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-subtle transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto surface-scroll px-6 py-5">{children}</div>
        {footer && (
          <div className="px-6 py-3.5 border-t border-line bg-muted-surface shrink-0 flex items-center justify-end gap-2.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
