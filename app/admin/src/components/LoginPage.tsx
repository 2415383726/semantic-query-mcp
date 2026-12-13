import { useState, type FormEvent } from "react";
import { AlertCircle, Eye, EyeOff, Lock, User } from "lucide-react";
import { BrandMark } from "./BrandMark";

interface LoginPageProps {
  onLogin: (username: string, password: string) => Promise<void>;
}

export function LoginPage({ onLogin }: LoginPageProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!username.trim() || !password) return;
    setError("");
    setSubmitting(true);
    try {
      await onLogin(username.trim(), password);
      setPassword("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "登录失败，请重试。");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-backdrop min-h-dvh flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-[408px]">
        <div className="flex items-center gap-3 mb-7">
          <BrandMark className="w-9 h-9 shrink-0 shadow-xs" />
          <div>
            <h1 className="text-[1.375rem] font-semibold tracking-[-0.025em] text-ink leading-tight">
              HR 查询管理
            </h1>
            <p className="text-[0.8125rem] text-ink-muted mt-0.5">
              达梦数据发布目录与角色表列权限控制台
            </p>
          </div>
        </div>

        <section
          aria-labelledby="login-heading"
          className="rounded-2xl border border-line bg-surface shadow-[0_8px_30px_rgba(15,28,30,0.06)] overflow-hidden"
        >
          <div className="px-6 pt-6 pb-2">
            <h2 id="login-heading" className="text-[1rem] font-semibold text-ink">
              管理员登录
            </h2>
            <p className="mt-1 text-[0.8125rem] text-ink-muted">
              请输入部署配置中的管理员凭据进入工作台。
            </p>
          </div>

          <form onSubmit={handleSubmit} className="px-6 pt-4 pb-6 space-y-4">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-danger-border bg-danger-soft px-3.5 py-2.5 text-[0.8125rem] text-danger"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label htmlFor="login-username" className="block text-[0.8125rem] font-medium text-ink-secondary mb-1.5">
                管理员账号
              </label>
              <div className="relative">
                <User
                  className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="login-username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  autoFocus
                  required
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="输入管理员账号"
                  className="w-full h-10 rounded-lg border border-line-strong bg-surface pl-9 pr-3 text-[0.875rem] text-ink placeholder:text-ink-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" className="block text-[0.8125rem] font-medium text-ink-secondary mb-1.5">
                密码
              </label>
              <div className="relative">
                <Lock
                  className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="输入密码"
                  className="w-full h-10 rounded-lg border border-line-strong bg-surface pl-9 pr-10 text-[0.875rem] text-ink placeholder:text-ink-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "隐藏密码" : "显示密码"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded text-ink-muted hover:text-ink transition-colors"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || !username.trim() || !password}
              className="w-full h-10 rounded-lg bg-brand hover:bg-brand-hover text-white text-[0.875rem] font-medium transition-colors disabled:opacity-50 mt-2"
            >
              {submitting ? "正在验证…" : "登录工作台"}
            </button>
          </form>
        </section>

        <p className="mt-5 text-center text-[0.8125rem] text-ink-muted">
          管理凭据独立于员工工号 · 多人协作请约定错峰编辑并在完成后退出
        </p>
      </div>
    </div>
  );
}
