import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { Bootstrap, Workspace } from "../lib/types";
import type { AuthStatus, Info as TrustInfo, Summary } from "../mygo";
import { useChat } from "../store/chat";

export type TrustChoice = {
  decided: boolean;
  trusted: boolean;
};

/**
 * Manage workspace trust prompts and resolve one pending decision at a time.
 */
function useProjectTrust() {
  const [trustOpen, setTrustOpen] = useState(false);
  const [trustInfo, setTrustInfo] = useState<TrustInfo | null>(null);
  const trustResolver = useRef<((choice: TrustChoice) => void) | null>(null);

  const ensureTrust = useCallback(async (ws: Workspace | null): Promise<TrustChoice> => {
    if (!ws) return { decided: true, trusted: false };
    try {
      const info = await api.workspaceTrust(ws.path);
      if (!info.requiresTrust) return { decided: true, trusted: true };
      if (info.decision === "trusted") return { decided: true, trusted: true };
      if (info.decision === "untrusted") return { decided: true, trusted: false };
      // Answer any earlier request first because only one dialog exists.
      trustResolver.current?.({ decided: false, trusted: false });
      const { promise, resolve } = Promise.withResolvers<TrustChoice>();
      trustResolver.current = resolve;
      setTrustInfo(info);
      setTrustOpen(true);
      return await promise;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      return { decided: false, trusted: false };
    }
  }, []);

  const settleTrust = useCallback((choice: TrustChoice) => {
    const resolve = trustResolver.current;
    trustResolver.current = null;
    setTrustOpen(false);
    setTrustInfo(null);
    resolve?.(choice);
  }, []);

  const chooseTrust = useCallback(
    async (trustedChoice: boolean) => {
      const info = trustInfo;
      if (!info) {
        settleTrust({ decided: false, trusted: false });
        return;
      }
      try {
        await api.setTrust(info.path, trustedChoice ? "trusted" : "untrusted");
        toast.success(
          trustedChoice ? t("Project trusted for new sessions") : t("Project set to untrusted"),
        );
        settleTrust({ decided: true, trusted: trustedChoice });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
        settleTrust({ decided: false, trusted: false });
      }
    },
    [settleTrust, trustInfo],
  );

  return {
    trustInfo,
    setTrustInfo,
    trustOpen,
    setTrustOpen,
    ensureTrust,
    settleTrust,
    chooseTrust,
  };
}

/**
 * Check provider authentication status for the onboarding checklist.
 */
function useAuthStatus({ boot, selectedPath }: { boot: Bootstrap | null; selectedPath?: string }) {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authChecking, setAuthChecking] = useState(false);
  const piCompatible = Boolean(boot?.pi.compatible);
  const onboardingDismissed = Boolean(boot?.settings.onboardingDismissed);
  const hasBoot = Boolean(boot);

  const checkAuth = useCallback(async () => {
    if (!piCompatible) {
      setAuthStatus(null);
      return;
    }
    setAuthChecking(true);
    try {
      setAuthStatus(await api.authReady(selectedPath ?? ""));
    } catch (err) {
      setAuthStatus({
        ready: false,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setAuthChecking(false);
    }
  }, [piCompatible, selectedPath]);

  useEffect(() => {
    if (!hasBoot || onboardingDismissed) return;
    void checkAuth();
  }, [hasBoot, onboardingDismissed, piCompatible, selectedPath, checkAuth]);

  return { authStatus, authChecking, checkAuth };
}

export type ProjectSessions = {
  projectSessions: Record<string, Summary[]>;
  sessionHasMore: Record<string, boolean>;
  pinnedPaths: Set<string>;
  setPinnedPaths: Dispatch<SetStateAction<Set<string>>>;
  refreshProjectSessions: () => Promise<void>;
  loadMoreSessions: (path: string) => Promise<void>;
  trustInfo: TrustInfo | null;
  setTrustInfo: Dispatch<SetStateAction<TrustInfo | null>>;
  trustOpen: boolean;
  setTrustOpen: Dispatch<SetStateAction<boolean>>;
  ensureTrust: (ws: Workspace | null) => Promise<TrustChoice>;
  settleTrust: (choice: TrustChoice) => void;
  chooseTrust: (trustedChoice: boolean) => Promise<void>;
  authStatus: AuthStatus | null;
  authChecking: boolean;
  checkAuth: () => Promise<void>;
};

/**
 * Manage paginated project sessions, pinned session paths, workspace trust,
 * and onboarding auth checks.
 */
export function useProjectSessions({
  boot,
  selected,
}: {
  boot: Bootstrap | null;
  selected: Workspace | null;
}): ProjectSessions {
  const [projectSessions, setProjectSessions] = useState<Record<string, Summary[]>>({});
  const [sessionHasMore, setSessionHasMore] = useState<Record<string, boolean>>({});
  const [pinnedPaths, setPinnedPaths] = useState<Set<string>>(new Set());
  const sessionRequest = useRef(0);

  useEffect(() => {
    let alive = true;
    void api
      .sessionPinned()
      .then((paths) => {
        if (alive) setPinnedPaths(new Set(paths));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const refreshProjectSessions = useCallback(async () => {
    const paths = new Set((boot?.recents ?? []).map((project) => project.path));
    if (selected?.path) paths.add(selected.path);
    if (paths.size === 0) {
      setProjectSessions({});
      setSessionHasMore({});
      return;
    }
    const request = ++sessionRequest.current;
    const entries = await Promise.all(
      [...paths].map(async (path) => {
        try {
          const page = await api.listSessionsPage(path, 0, 80);
          return [path, page] as const;
        } catch {
          return [path, null] as const;
        }
      }),
    );
    if (request === sessionRequest.current) {
      setProjectSessions((current) => {
        const next: Record<string, Summary[]> = {};
        for (const [path, page] of entries) {
          next[path] = page ? page.items : (current[path] ?? []);
        }
        return next;
      });
      setSessionHasMore((current) => {
        const next: Record<string, boolean> = {};
        for (const [path, page] of entries) {
          next[path] = page ? page.hasMore : (current[path] ?? false);
        }
        return next;
      });
    }
  }, [boot?.recents, selected?.path]);

  const loadMoreSessions = useCallback(
    async (path: string) => {
      const existing = projectSessions[path] ?? [];
      const page = await api.listSessionsPage(path, existing.length, 50);
      setProjectSessions((current) => {
        const known = new Set((current[path] ?? []).map((item) => item.path));
        return {
          ...current,
          [path]: [...(current[path] ?? []), ...page.items.filter((item) => !known.has(item.path))],
        };
      });
      setSessionHasMore((current) => ({ ...current, [path]: page.hasMore }));
    },
    [projectSessions],
  );

  const openSessionPaths = useChat((s) =>
    Object.values(s.sessions)
      .map((session) => session.path)
      .filter((path): path is string => Boolean(path))
      .sort((a, b) => a.localeCompare(b))
      .join("\n"),
  );

  useEffect(() => {
    void refreshProjectSessions();
  }, [refreshProjectSessions]);

  useEffect(() => {
    if (openSessionPaths) void refreshProjectSessions();
  }, [openSessionPaths, refreshProjectSessions]);

  const trust = useProjectTrust();
  const auth = useAuthStatus({ boot, selectedPath: selected?.path });

  return {
    projectSessions,
    sessionHasMore,
    pinnedPaths,
    setPinnedPaths,
    refreshProjectSessions,
    loadMoreSessions,
    ...trust,
    ...auth,
  };
}
