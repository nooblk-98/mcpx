import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isDashboardIntent, isDashboardRoute, type DashboardRoute } from "../../shared/ipc-channels";
import type { DesktopTab } from "../../shared/desktop-settings";
import type { TelemetryTab } from "../../shared/ipc-contract";
import { api } from "../lib/api";

export type Route = DashboardRoute;

export type Intent =
  | { type: "add-server" }
  | { type: "find-existing" }
  | { type: "sign-in"; serverName: string };

interface ProjectSelection {
  path: string;
  pendingName?: string;
}

interface NavigationState {
  route: Route;
  /** Selected server (Servers detail page), if any. */
  serverName: string | null;
  /** Selected project (Projects detail), if any. */
  projectSelection: ProjectSelection | null;
  focusInstalledAddons: boolean;
  intent: Intent | null;
  /** Route the person asked for while the current page holds unsaved edits. */
  pendingRoute: Route | null;
  go: (route: Route) => void;
  openServer: (name: string | null) => void;
  openProject: (path: string | null, pendingName?: string) => void;
  confirmProject: (path: string) => void;
  openInstalledAddons: () => void;
  request: (intent: Intent) => void;
  clearIntent: () => void;
  /** Mark the current page as holding unsaved edits that must block navigation. */
  setRouteDirty: (dirty: boolean) => void;
  confirmRouteChange: () => void;
  cancelRouteChange: () => void;
}

const NavigationContext = createContext<NavigationState | null>(null);

/** Desktop settings persist the last tab; it predates Clients/Add-ons naming. */
const ROUTE_TO_TAB: Record<Route, DesktopTab> = { servers: "servers", clients: "harnesses", projects: "projects", addons: "plugins", skills: "skills", settings: "settings" };
const TAB_TO_ROUTE: Record<string, Route> = { overview: "servers", servers: "servers", harnesses: "clients", activity: "clients", projects: "projects", plugins: "addons", skills: "skills", settings: "settings" };
const TELEMETRY_TABS: Partial<Record<Route, TelemetryTab>> = { servers: "servers", projects: "projects", addons: "plugins", settings: "settings" };

/**
 * Parses internal dashboard navigation, including a Servers detail selection.
 */
export function parseNavigation(value: unknown): { route: Route; intent: Intent | null; serverName?: string } | null {
  if (!isDashboardIntent(value)) return null;
  if (typeof value !== "string") return { ...value, intent: null };
  if (isDashboardRoute(value)) return { route: value, intent: null };
  if (value === "servers:add") return { route: "servers", intent: { type: "add-server" } };
  return { route: "servers", intent: { type: "sign-in", serverName: value.slice("servers:auth:".length) } };
}

export function NavigationProvider({ children, initialRoute = "servers" }: { children: ReactNode; initialRoute?: Route }) {
  const [route, setRoute] = useState<Route>(initialRoute);
  const [serverName, setServerName] = useState<string | null>(null);
  const [projectSelection, setProjectSelection] = useState<ProjectSelection | null>(null);
  const [focusInstalledAddons, setFocusInstalledAddons] = useState(false);
  const [intent, setIntent] = useState<Intent | null>(null);
  const [routeDirty, setRouteDirty] = useState(false);
  const [pending, setPending] = useState<{ route: Route; serverName: string | null; focusInstalled: boolean } | null>(null);
  const navigated = useRef(false);

  const applyRoute = useCallback((next: Route, selectedServer: string | null = null) => {
    navigated.current = true;
    setRoute(next);
    setServerName(selectedServer);
    setFocusInstalledAddons(false);
    const telemetryTab = TELEMETRY_TABS[next];
    if (telemetryTab) void api().telemetry.captureTabViewed(telemetryTab).catch(() => {});
    void api().settings.update({ activeTab: ROUTE_TO_TAB[next] }).catch(() => {});
  }, []);

  const go = useCallback((next: Route, selectedServer: string | null = null, focusInstalled = false) => {
    if (routeDirty && next !== route) {
      setPending({ route: next, serverName: selectedServer, focusInstalled });
      return;
    }
    applyRoute(next, selectedServer);
  }, [applyRoute, route, routeDirty]);

  const confirmRouteChange = useCallback(() => {
    if (!pending) return;
    const { route: next, serverName: selectedServer, focusInstalled } = pending;
    setPending(null);
    setRouteDirty(false);
    applyRoute(next, selectedServer);
    if (focusInstalled) setFocusInstalledAddons(true);
  }, [applyRoute, pending]);

  // Restore the last tab once.
  useEffect(() => {
    let cancelled = false;
    void api().settings.get().then((settings) => {
      const restored = settings.activeTab ? TAB_TO_ROUTE[settings.activeTab] : undefined;
      if (!cancelled && !navigated.current && restored) setRoute(restored);
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Main-process navigation (menu items, tray, popover hand-offs).
  useEffect(() => api().app.onNavigate((raw) => {
    const parsed = parseNavigation(raw);
    if (!parsed) return;
    go(parsed.route, parsed.serverName);
    if (parsed.intent && !(routeDirty && parsed.route !== route)) setIntent(parsed.intent);
  }), [go, routeDirty, route]);

  const value = useMemo<NavigationState>(() => ({
    route,
    serverName,
    projectSelection,
    focusInstalledAddons,
    intent,
    pendingRoute: pending?.route ?? null,
    go,
    openServer: (name) => {
      if (route !== "servers") go("servers", name);
      else {
        navigated.current = true;
        setServerName(name);
      }
    },
    openProject: (path, pendingName) => setProjectSelection(path === null ? null : { path, pendingName }),
    confirmProject: (path) => setProjectSelection((current) =>
      current?.path === path && current.pendingName !== undefined ? { path } : current
    ),
    openInstalledAddons: () => {
      if (routeDirty && route !== "addons") {
        setPending({ route: "addons", serverName: null, focusInstalled: true });
        return;
      }
      navigated.current = true;
      setRoute("addons");
      setServerName(null);
      setFocusInstalledAddons(true);
    },
    request: (next) => setIntent(next),
    clearIntent: () => setIntent(null),
    setRouteDirty,
    confirmRouteChange,
    cancelRouteChange: () => { setPending(null); setIntent(null); }
  }), [route, serverName, projectSelection, focusInstalledAddons, intent, pending, go, applyRoute, routeDirty, confirmRouteChange]);

  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}

export function useNavigation(): NavigationState {
  const context = useContext(NavigationContext);
  if (!context) throw new Error("useNavigation must be used inside <NavigationProvider>");
  return context;
}
