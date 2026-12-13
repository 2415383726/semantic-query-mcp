import { useState, type ReactNode } from "react";
import {
  BarChart3,
  Database,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import type { NavSection } from "../types";
import { BrandMark } from "./BrandMark";

interface NavItem {
  id: NavSection;
  label: string;
  count?: number;
  icon: typeof LayoutDashboard;
}

interface AppShellProps {
  username: string;
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  counts: {
    datasets: number;
    objects: number;
    roles: number;
    relations: number;
    metrics: number;
  };
  refreshing: boolean;
  onRefresh: () => void;
  onLogout: () => void;
  children: ReactNode;
}

export function AppShell({
  username,
  activeSection,
  onSelectSection,
  counts,
  refreshing,
  onRefresh,
  onLogout,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems: NavItem[] = [
    { id: "overview", label: "总览", icon: LayoutDashboard },
    { id: "publications", label: "发布对象", count: counts.datasets, icon: Database },
    { id: "roles", label: "角色授权", count: counts.roles, icon: ShieldCheck },
    { id: "relationships", label: "联查关系", count: counts.relations, icon: GitBranch },
    { id: "metrics", label: "统计指标", count: counts.metrics, icon: BarChart3 },
  ];

  const currentItem = navItems.find((item) => item.id === activeSection) ?? navItems[0]!;

  function handleNavigate(section: NavSection) {
    setMobileMenuOpen(false);
    onSelectSection(section);
  }

  const sidebarContent = (
    <div className="flex flex-col h-full bg-rail text-rail-ink">
      <div className="h-14 px-4 flex items-center justify-between border-b border-rail-border shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandMark className="w-7 h-7 shrink-0" />
          <div className="min-w-0">
            <div className="text-[1rem] font-semibold tracking-[-0.02em] text-white truncate">
              HR 查询管理
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="关闭菜单"
          className="lg:hidden p-1.5 rounded-lg text-rail-muted hover:text-white hover:bg-rail-hover transition-colors"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <nav aria-label="主导航" className="flex-1 min-h-0 px-2.5 py-3.5 space-y-1 overflow-y-auto rail-scroll">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavigate(item.id)}
              aria-current={active ? "page" : undefined}
              className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-[0.875rem] transition-colors ${
                active
                  ? "bg-brand text-white font-semibold shadow-xs"
                  : "text-rail-muted hover:bg-rail-hover hover:text-white font-medium"
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${active ? "text-white" : "text-rail-muted"}`}
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </span>
              {item.count !== undefined && (
                <span
                  className={`tabular-nums text-[0.8125rem] px-1.5 py-0.5 rounded-md ${
                    active ? "bg-white/18 text-white font-semibold" : "text-rail-muted"
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-rail-border shrink-0 space-y-2.5 bg-[#08172b]/70">
        <div className="px-2 py-1 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[0.8125rem] font-medium text-white truncate">{username}</div>
            <div className="text-[0.8125rem] text-rail-muted">目录管理员</div>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            title="从达梦和目录刷新数据"
            aria-label="刷新目录数据"
            className="p-1.5 rounded-lg text-rail-muted hover:text-white hover:bg-rail-hover transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-rail-border bg-rail-hover/60 text-[0.8125rem] font-medium text-rail-ink hover:bg-rail-hover hover:border-[#345985] transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
          <span>退出登录</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh lg:h-dvh lg:overflow-hidden flex flex-col lg:flex-row bg-canvas">
      {/* Desktop Deep Aviation Navy Rail */}
      <aside className="hidden lg:flex lg:flex-col w-56 shrink-0 bg-rail border-r border-rail-border">
        {sidebarContent}
      </aside>

      {/* Mobile Top Header */}
      <header className="lg:hidden sticky top-0 z-30 h-14 px-3.5 bg-rail text-white border-b border-rail-border flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="打开导航菜单"
            className="p-1.5 -ml-1 rounded-lg text-rail-muted hover:text-white hover:bg-rail-hover transition-colors"
          >
            <Menu className="w-5 h-5" aria-hidden="true" />
          </button>
          <BrandMark className="w-6 h-6 shrink-0" />
          <span className="text-[0.9375rem] font-semibold text-white truncate">HR 查询管理</span>
          <span className="text-[#5d82ab]">/</span>
          <span className="text-[0.875rem] font-medium text-rail-ink truncate">
            {currentItem.label}
          </span>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="刷新目录数据"
          className="p-2 rounded-lg text-rail-muted hover:text-white hover:bg-rail-hover transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
        </button>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div
          className="lg:hidden fixed inset-0 z-40 flex bg-[#0b1f38]/55 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="导航菜单"
          onClick={(event) => {
            if (event.target === event.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <div className="w-64 max-w-[82vw] h-full shadow-2xl">{sidebarContent}</div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 min-h-0 flex flex-col lg:h-dvh lg:overflow-hidden">
        {children}
      </main>
    </div>
  );
}
