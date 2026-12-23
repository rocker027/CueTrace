import { useCallback, useEffect, useRef, useState } from "react";
import { listWorkspaceMeetings, searchMeetings } from "../lib/ipc";
import { useMeetingStore } from "../stores/meetingStore";
import { useWorkspaceStore } from "../stores/workspaceStore";
import type { MeetingSummary } from "../lib/types";

export type MeetingScopeChoice = "here" | "everywhere";

const PAGE = 50;

export interface WorkspaceMeetings {
  meetings: MeetingSummary[];
  total: number;
  loading: boolean;
  error: string | null;
  loadMore: () => void;
  retry: () => void;
  hasMore: boolean;
}

type Page = Pick<WorkspaceMeetings, "meetings" | "total" | "loading" | "error">;
const PENDING: Page = { meetings: [], total: 0, loading: true, error: null };

/**
 * The meetings the rail shows: this workspace's (search runs in it), or all of
 * them. Reloads when workspaces change, a meeting ends, or one is moved or
 * renamed. Late answers of an older request are dropped.
 */
export function useWorkspaceMeetings(workspaceId: string, query: string, scope: MeetingScopeChoice, pageSize: number = PAGE): WorkspaceMeetings {
  const revision = useWorkspaceStore((s) => s.revision);
  const unavailable = useWorkspaceStore((s) => s.unavailable);
  const recent = useMeetingStore((s) => s.recentMeetings);
  const q = query.trim();
  // Scope the rendered rows to the request, even before the next effect runs.
  // Growing the same page or refreshing metadata can keep its visible rows.
  const key = JSON.stringify([workspaceId, scope, q, pageSize]);
  const [state, setState] = useState<Page & { key: string }>({ ...PENDING, key });
  const [page, setPage] = useState({ key, limit: pageSize });
  const [attempt, setAttempt] = useState(0);
  const seq = useRef(0);
  const limit = page.key === key ? page.limit : pageSize;
  const visible = state.key === key ? state : PENDING;

  useEffect(() => {
    if (page.key !== key) setPage({ key, limit: pageSize });
  }, [key, page.key, pageSize]);

  useEffect(() => {
    const mine = ++seq.current;
    const done = (meetings: MeetingSummary[], total: number) => {
      if (mine === seq.current) setState({ key, meetings, total, loading: false, error: null });
    };
    const failed = (e: unknown) => {
      if (mine !== seq.current) return;
      const error = e instanceof Error ? e.message : String(e);
      setState((s) => ({ ...s, loading: false, error }));
    };
    setState((s) => s.key === key ? { ...s, loading: true, error: null } : { ...PENDING, key });
    // Debounced typing; the first load is immediate.
    const timer = setTimeout(
      () => {
        if (scope === "everywhere") {
          if (!q) return done(recent, recent.length);
          searchMeetings(q).then((r) => done(r, r.length), failed);
          return;
        }
        if (unavailable) {
          // Workspaces can't be read: everything is in General.
          const list = q ? recent.filter((m) => m.title.toLowerCase().includes(q.toLowerCase())) : recent;
          return done(list, list.length);
        }
        listWorkspaceMeetings(workspaceId, q || null, limit, 0).then((page) => done(page.meetings ?? [], page.total ?? 0), failed);
      },
      q ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      seq.current++;
    };
  }, [key, workspaceId, q, scope, limit, revision, recent, unavailable, attempt]);

  const loadMore = useCallback(() => setPage({ key, limit: limit + pageSize }), [key, limit, pageSize]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return {
    meetings: visible.meetings,
    total: visible.total,
    loading: visible.loading,
    error: visible.error,
    loadMore,
    retry,
    hasMore: scope === "here" && visible.meetings.length < visible.total,
  };
}
