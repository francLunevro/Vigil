import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

// ──────────────────── Data fetching ────────────────────
// Runs `fn` on mount and whenever `deps` change, and exposes loading / error /
// reload. A monotonically increasing sequence guards against an older request
// resolving after a newer one (a fast refresh button clicking twice).
const LOADING = { data: null, loading: true, error: null };

export function useAsync(fn, deps = [], { keepDataOnError = false } = {}) {
    const [state, setState] = useState(LOADING);
    const seq = useRef(0);
    const request = useCallback(fn, deps);
    const activeRequest = useRef(null);

    const run = useCallback(() => {
        if (activeRequest.current !== request) return;
        const id = ++seq.current;
        setState((s) => ({ ...LOADING, request, data: s.request === request ? s.data : null }));
        Promise.resolve()
            .then(request)
            .then((data) => { if (id === seq.current) setState({ request, data, loading: false, error: null }); })
            .catch((error) => {
                if (id === seq.current) setState((previous) => ({
                    request,
                    loading: false,
                    data: keepDataOnError && previous.request === request ? previous.data : null,
                    error,
                }));
            });
    }, [request, keepDataOnError]);

    useEffect(() => {
        activeRequest.current = request;
        run();
        return () => { activeRequest.current = null; seq.current += 1; };
    }, [run, request]);
    return { ...(state.request === request ? state : LOADING), reload: run };
}

// ──────────────────── Server selection ────────────────────
// Several screens (Moderation, Insights, …) are scoped to one server. The
// selection is shared via localStorage so switching screens doesn't reset it.
export const WorkspaceContext = createContext(null);
export const SessionContext = createContext(null);
export const PendingChangesContext = createContext(null);

export function useStoredServer() {
    const [serverId, setServerId] = useState(() => {
        try { return localStorage.getItem('vigil-server') || ''; } catch { return ''; }
    });
    const choose = useCallback((id) => {
        setServerId(id || '');
        try { localStorage.setItem('vigil-server', id || ''); } catch { /* private mode */ }
    }, []);
    return [serverId, choose];
}

export function useServers() {
    return useContext(WorkspaceContext).servers;
}

export function useServerSelection() {
    const { serverId, choose } = useContext(WorkspaceContext);
    return [serverId, choose];
}

export function useSession() {
    return useContext(SessionContext);
}

export function useUnsavedChanges(dirty) {
    const changes = useContext(PendingChangesContext);
    useEffect(() => {
        if (!changes || !dirty) return undefined;
        const edit = Symbol();
        changes.add(edit);
        return () => { changes.delete(edit); };
    }, [changes, dirty]);
}

// Text-like channels for a guild (text / announcement / forum), used by the
// screens that post into a chosen channel.
export function useTextChannels(guildId) {
    return useAsync(
        () => (guildId
            ? api.get('/api/server/' + guildId + '/channels').then((cs) => cs.filter((c) => [0, 5, 15].includes(c.typeId)))
            : Promise.resolve([])),
        [guildId]
    );
}

// Picks a default server once the list arrives, when nothing is selected yet.
export function useDefaultServer(servers, serverId, choose) {
    useEffect(() => {
        if (!serverId && Array.isArray(servers) && servers.length) choose(servers[0].id);
    }, [servers, serverId, choose]);
}

// ──────────────────── Routing ────────────────────
// The dashboard is a single page with section tabs, not URL-addressed pages.
// Hash routing keeps deep links and the back button working without needing a
// server-side SPA fallback, which matters when the bot serves static files.
export function useHashRoute(fallback = 'overview', confirmLeave = null) {
    const read = () => window.location.hash.replace(/^#\/?/, '') || fallback;
    const [route, setRoute] = useState(read);

    useEffect(() => {
        const onChange = () => {
            const next = read();
            if (next === route) return;
            if (confirmLeave && !confirmLeave()) {
                window.history.replaceState(null, '', '#/' + route);
                return;
            }
            setRoute(next);
        };
        window.addEventListener('hashchange', onChange);
        return () => window.removeEventListener('hashchange', onChange);
    }, [route, fallback, confirmLeave]);

    const navigate = useCallback((id) => {
        if (read() === id) return;
        window.location.hash = '/' + id;
    }, []);

    return [route, navigate];
}

// ──────────────────── Formatting ────────────────────

export function num(value) {
    if (value === null || value === undefined || value === '') return '—';
    const n = Number(value);
    return Number.isFinite(n) ? n.toLocaleString() : String(value);
}

// "in 3m" / "in 2d" from a millisecond timestamp in the FUTURE — token and
// session expiries. timeAgo() only counts backwards, so a future timestamp
// would clamp to "0s ago" and read as long expired.
export function timeUntil(ts) {
    if (!ts) return '—';
    const secs = Math.floor((Number(ts) - Date.now()) / 1000);
    if (!Number.isFinite(secs)) return '—';
    if (secs <= 0) return 'expired';
    if (secs < 3600) return 'in ' + Math.max(1, Math.floor(secs / 60)) + 'm';
    if (secs < 86400) return 'in ' + Math.floor(secs / 3600) + 'h';
    return 'in ' + Math.floor(secs / 86400) + 'd';
}

// "3m ago" / "2d ago" from a millisecond timestamp.
export function timeAgo(ts) {
    if (!ts) return '—';
    const secs = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (secs < 60) return secs + 's ago';
    if (secs < 3600) return Math.floor(secs / 60) + 'm ago';
    if (secs < 86400) return Math.floor(secs / 3600) + 'h ago';
    return Math.floor(secs / 86400) + 'd ago';
}

export function mb(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n.toFixed(1) + ' MB' : '—';
}

// A number with an explicit sign, for net-growth readouts.
export function signed(value) {
    const n = Number(value) || 0;
    return (n >= 0 ? '+' : '') + n.toLocaleString();
}

// ──────────────────── Downloads ────────────────────

// Saves `payload` as pretty-printed JSON under `filename`, entirely client
// side. Shared by the bot-config export (System) and the growth-data export
// (Analytics) so the anchor/revoke dance lives in one place.
export function downloadJson(payload, filename) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

// YYYY-MM-DD stamp for export filenames.
export function todayStamp() {
    return new Date().toISOString().slice(0, 10);
}
