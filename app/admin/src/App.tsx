import { useCallback, useEffect, useRef, useState } from "react";
import { api, setUnauthorizedHandler } from "./api";
import { AppShell } from "./components/AppShell";
import { ConfirmModal, type ConfirmOptions } from "./components/ConfirmModal";
import { LoginPage } from "./components/LoginPage";
import { ToastStack, type ToastItem, type ToastTone } from "./components/Toast";
import { MetricsPage } from "./pages/MetricsPage";
import { OverviewPage } from "./pages/OverviewPage";
import { PublicationsPage } from "./pages/PublicationsPage";
import { RelationshipsPage } from "./pages/RelationshipsPage";
import { RolesPage } from "./pages/RolesPage";
import type {
  DatabaseObject,
  NavSection,
  PublishedDataset,
  PublishedMetric,
  PublishedRelation,
  RoleSummary,
} from "./types";

interface PendingConfirm {
  options: ConfirmOptions;
  resolve: (value: boolean) => void;
}

export function App() {
  const [authState, setAuthState] = useState<"checking" | "unauthenticated" | "authenticated">(
    "checking",
  );
  const [username, setUsername] = useState("");
  const [activeSection, setActiveSection] = useState<NavSection>("overview");
  const [initialPublicationObject, setInitialPublicationObject] = useState<string | null>(null);
  const [openPickerOnMount, setOpenPickerOnMount] = useState(false);

  const [objects, setObjects] = useState<DatabaseObject[]>([]);
  const [datasets, setDatasets] = useState<PublishedDataset[]>([]);
  const [roles, setRoles] = useState<RoleSummary[]>([]);
  const [relations, setRelations] = useState<PublishedRelation[]>([]);
  const [metrics, setMetrics] = useState<PublishedMetric[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const [dirty, setDirty] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const toastCounter = useRef(0);

  const notify = useCallback((message: string, tone: ToastTone = "info") => {
    const id = ++toastCounter.current;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    if (tone !== "error") {
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4200);
    }
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setPendingConfirm({ options, resolve });
    });
  }, []);

  const resolveConfirm = useCallback((result: boolean) => {
    setPendingConfirm((current) => {
      current?.resolve(result);
      return null;
    });
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    setRefreshing(true);
    try {
      const [nextObjects, nextDatasets, nextRoles, nextRelData] = await Promise.all([
        api.listObjects(),
        api.listDatasets(),
        api.listRoles(),
        api.listRelationships(),
      ]);
      setObjects(nextObjects);
      setDatasets(nextDatasets);
      setRoles(nextRoles);
      setRelations(nextRelData.relations);
      setMetrics(nextRelData.metrics);
    } finally {
      setRefreshing(false);
    }
  }, []);

  const reloadCatalogOnly = useCallback(async () => {
    const [nextDatasets, nextRelData] = await Promise.all([
      api.listDatasets(),
      api.listRelationships(),
    ]);
    setDatasets(nextDatasets);
    setRelations(nextRelData.relations);
    setMetrics(nextRelData.metrics);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthState("unauthenticated");
      setUsername("");
      setDirty(false);
      notify("管理员会话已失效，请重新登录。", "error");
    });
    return () => setUnauthorizedHandler(null);
  }, [notify]);

  useEffect(() => {
    let cancelled = false;
    api
      .getSession()
      .then(async (session) => {
        if (cancelled) return;
        setUsername(session.username);
        await loadWorkspaceData();
        if (!cancelled) setAuthState("authenticated");
      })
      .catch(() => {
        if (!cancelled) setAuthState("unauthenticated");
      });
    return () => {
      cancelled = true;
    };
  }, [loadWorkspaceData]);

  async function handleLogin(user: string, pass: string) {
    await api.login(user, pass);
    const session = await api.getSession();
    setUsername(session.username);
    await loadWorkspaceData();
    setAuthState("authenticated");
    setActiveSection("overview");
  }

  async function handleLogout() {
    if (dirty) {
      const proceed = await confirm({
        title: "存在未保存的修改",
        description: "当前页面还有尚未保存的配置，退出登录将丢失这些修改。",
        confirmLabel: "放弃并退出",
        tone: "warning",
      });
      if (!proceed) return;
    }
    try {
      await api.logout();
    } catch {
      // Clear local session regardless
    }
    setAuthState("unauthenticated");
    setUsername("");
    setDirty(false);
    setActiveSection("overview");
  }

  async function handleSelectSection(next: NavSection) {
    if (next === activeSection) return;
    if (dirty) {
      const proceed = await confirm({
        title: "放弃当前页面的未保存修改？",
        description: "切换功能模块将丢弃尚未保存的表单编辑。",
        confirmLabel: "放弃并切换",
        tone: "warning",
      });
      if (!proceed) return;
      setDirty(false);
    }
    setActiveSection(next);
  }

  async function handleInspectDataset(datasetId: string) {
    if (dirty) {
      const proceed = await confirm({
        title: "放弃当前页面的未保存修改？",
        description: "跳转至发布对象详情将丢弃当前未保存修改。",
        confirmLabel: "放弃并前往",
        tone: "warning",
      });
      if (!proceed) return;
      setDirty(false);
    }
    setOpenPickerOnMount(false);
    setInitialPublicationObject(datasetId);
    setActiveSection("publications");
  }

  async function handleStartPublishNew() {
    if (dirty) {
      const proceed = await confirm({
        title: "放弃当前页面的未保存修改？",
        description: "前往检索并发布新对象将丢弃当前未保存修改。",
        confirmLabel: "放弃并继续",
        tone: "warning",
      });
      if (!proceed) return;
      setDirty(false);
    }
    setInitialPublicationObject(null);
    setOpenPickerOnMount(true);
    setActiveSection("publications");
  }

  const consumePublicationIntent = useCallback(() => {
    setInitialPublicationObject(null);
    setOpenPickerOnMount(false);
  }, []);

  async function handleManualRefresh() {
    try {
      await loadWorkspaceData();
      notify("已同步最新达梦对象与目录配置。", "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : "刷新失败。", "error");
    }
  }

  return (
    <>
      {authState === "checking" && (
        <div className="min-h-dvh flex items-center justify-center bg-canvas text-[0.875rem] text-ink-muted">
          正在连接 HR 查询管理台…
        </div>
      )}

      {authState === "unauthenticated" && <LoginPage onLogin={handleLogin} />}

      {authState === "authenticated" && (
        <AppShell
          username={username}
          activeSection={activeSection}
          onSelectSection={(section) => void handleSelectSection(section)}
          counts={{
            datasets: datasets.length,
            objects: objects.length,
            roles: roles.length,
            relations: relations.length,
            metrics: metrics.length,
          }}
          refreshing={refreshing}
          onRefresh={() => void handleManualRefresh()}
          onLogout={() => void handleLogout()}
        >
          {activeSection === "overview" && (
            <OverviewPage
              objects={objects}
              datasets={datasets}
              roles={roles}
              relations={relations}
              metrics={metrics}
              onNavigate={(section) => void handleSelectSection(section)}
              onInspectDataset={(id) => void handleInspectDataset(id)}
              onStartPublishNew={() => void handleStartPublishNew()}
            />
          )}

          {activeSection === "publications" && (
            <PublicationsPage
              objects={objects}
              datasets={datasets}
              relations={relations}
              metrics={metrics}
              initialSelectedObject={initialPublicationObject}
              openPickerOnMount={openPickerOnMount}
              onConsumeIntent={consumePublicationIntent}
              onChanged={reloadCatalogOnly}
              onDirtyChange={setDirty}
              onConfirm={confirm}
              onNotify={notify}
            />
          )}

          {activeSection === "roles" && (
            <RolesPage
              roles={roles}
              datasets={datasets}
              onDirtyChange={setDirty}
              onConfirm={confirm}
              onNotify={notify}
            />
          )}

          {activeSection === "relationships" && (
            <RelationshipsPage
              datasets={datasets}
              relations={relations}
              onChanged={reloadCatalogOnly}
              onDirtyChange={setDirty}
              onConfirm={confirm}
              onNotify={notify}
            />
          )}

          {activeSection === "metrics" && (
            <MetricsPage
              datasets={datasets}
              metrics={metrics}
              onChanged={reloadCatalogOnly}
              onDirtyChange={setDirty}
              onConfirm={confirm}
              onNotify={notify}
            />
          )}
        </AppShell>
      )}

      <ConfirmModal
        options={pendingConfirm?.options ?? null}
        onConfirm={() => resolveConfirm(true)}
        onCancel={() => resolveConfirm(false)}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
