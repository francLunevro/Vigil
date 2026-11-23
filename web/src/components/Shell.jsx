import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useLiveConnection } from '../live.jsx';
import { Button, Dialog, Icon, ServerIcon, Status } from './ui.jsx';
import { useToast } from './Toast.jsx';
import CommandPalette from './CommandPalette.jsx';

const NAV = [
    { group: 'Workspace', items: [
        { id: 'overview', label: 'Overview', icon: 'grid' },
        { id: 'servers', label: 'Servers', icon: 'server' },
        { id: 'activity', label: 'Member activity', icon: 'pulse' },
    ] },
    { group: 'Moderation', items: [
        { id: 'moderation', label: 'Cases', icon: 'shield' },
        { id: 'automod', label: 'Automod', icon: 'sliders' },
        { id: 'member-reports', label: 'Member reports', icon: 'alert' },
        { id: 'ban-appeals', label: 'Ban appeals', icon: 'log' },
        { id: 'warning-thresholds', label: 'Warning thresholds', icon: 'bell' },
    ] },
    { group: 'Community', items: [
        { id: 'tickets', label: 'Tickets', icon: 'ticket' },
        { id: 'greetings', label: 'Greetings', icon: 'heart' },
        { id: 'reaction-roles', label: 'Reaction roles', icon: 'star' },
        { id: 'role-menus', label: 'Role menus', icon: 'layers' },
        { id: 'temp-voice', label: 'Temporary voice', icon: 'pulse' },
        { id: 'voice-presence', label: 'Voice presence', icon: 'users' },
        { id: 'invites', label: 'Invites', icon: 'users' },
        { id: 'giveaways', label: 'Giveaways', icon: 'star' },
        { id: 'polls', label: 'Polls & announcements', icon: 'chart' },
        { id: 'reminders', label: 'Reminders', icon: 'bell' },
    ] },
    { group: 'Monitoring', items: [
        { id: 'auditlog', label: 'Audit log', icon: 'log' },
        { id: 'logging', label: 'Logging settings', icon: 'sliders' },
        { id: 'analytics', label: 'Analytics', icon: 'chart' },
        { id: 'insights', label: 'Server insights', icon: 'chart' },
        { id: 'bot-activity', label: 'Bot activity', icon: 'pulse' },
        { id: 'server-compare', label: 'Server comparison', icon: 'chart' },
        { id: 'cmd-heatmap', label: 'Command heatmap', icon: 'grid' },
        { id: 'errors', label: 'Errors', icon: 'alert' },
    ] },
    { group: 'Administration', items: [
        { id: 'commands', label: 'Commands', icon: 'terminal' },
        { id: 'custom-commands', label: 'Custom commands', icon: 'terminal' },
        { id: 'access', label: 'Dashboard access', icon: 'users' },
        { id: 'webhooks', label: 'Webhooks', icon: 'layers' },
        { id: 'api-tokens', label: 'API tokens', icon: 'terminal' },
        { id: 'rate-limits', label: 'Rate limits', icon: 'sliders' },
        { id: 'system', label: 'System & backups', icon: 'server' },
        { id: 'settings', label: 'Customize', icon: 'sliders' },
    ] },
];

const SECTIONS = NAV.flatMap(({ group, items }) => items.map((item) => ({ ...item, group })));
export const SECTION_LABELS = Object.fromEntries(SECTIONS.map(({ id, label }) => [id, label]));
const OWNER_ROUTES = new Set(['errors', 'system', 'settings', 'webhooks', 'api-tokens', 'rate-limits']);
const FEED_LABELS = { connected: 'Live feed', reconnecting: 'Feed reconnecting', connecting: 'Feed connecting', unavailable: 'Feed unavailable' };

function ServerContext({ server, servers, onSwitchServer }) {
    const list = servers.data || [];
    return (
        <div className="workspace-server">
            <ServerIcon key={server?.id} server={server} />
            <div className="workspace-server-text">
                <span>Selected server</span>
                {list.length > 1 ? (
                    <select aria-label="Switch server" value={server?.id || ''} onChange={(event) => onSwitchServer(event.target.value)}>
                        {!server && <option value="" disabled>Choose a server</option>}
                        {list.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                    </select>
                ) : (
                    <strong title={server?.name}>{server?.name || (servers.error ? 'Unavailable' : servers.loading ? 'Loading…' : 'No servers')}</strong>
                )}
            </div>
            {servers.error && <Button type="button" variant="ghost" icon="refresh" aria-label="Retry loading servers" onClick={servers.reload} />}
        </div>
    );
}

function Navigation({ current, scoped, onSelect }) {
    return (
        <nav className="workspace-nav" aria-label="Dashboard">
            {NAV.map(({ group, items }) => (
                <div className="workspace-nav-group" key={group}>
                    <p>{group}</p>
                    <ul>
                        {items.filter(({ id }) => scoped !== true || !OWNER_ROUTES.has(id)).map(({ id, label, icon }) => (
                            <li key={id}>
                                <a href={'#/' + id} aria-current={current === id ? 'page' : undefined} onClick={onSelect}>
                                    <Icon name={icon} /> <span>{label}</span>
                                </a>
                            </li>
                        ))}
                    </ul>
                </div>
            ))}
        </nav>
    );
}

export function Shell({ route, navigate, theme, onToggleTheme, title, logoUrl, servers, server, serverScoped, onSwitchServer, session, scoped, children }) {
    const [mobileOpen, setMobileOpen] = useState(false);
    const [paletteOpen, setPaletteOpen] = useState(false);
    const [signingOut, setSigningOut] = useState(false);
    const main = useRef(null);
    const previousRoute = useRef(route);
    const toast = useToast();
    const connection = useLiveConnection();
    const isServer = route.startsWith('server/');
    const current = isServer ? 'servers' : route;
    const section = SECTIONS.find(({ id }) => id === current);
    const sections = scoped === true ? SECTIONS.filter(({ id }) => !OWNER_ROUTES.has(id)) : SECTIONS;
    const brand = title || 'Vigil';

    useEffect(() => {
        function onKey(event) {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
                event.preventDefault();
                setMobileOpen(false);
                setPaletteOpen((open) => !open);
            }
        }
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    useEffect(() => {
        if (previousRoute.current === route) return;
        previousRoute.current = route;
        setMobileOpen(false);
        main.current.focus();
        window.scrollTo(0, 0);
    }, [route]);

    async function logout() {
        if (signingOut) return;
        setSigningOut(true);
        try {
            await api.post('/api/logout');
            window.location.href = '/login';
        } catch (err) {
            if (err.status !== 401) toast('Sign-out failed. Try again.', true);
            setSigningOut(false);
        }
    }

    return (
        <div className="app">
            <a className="skip-link" href="#dashboard-main" onClick={(event) => { event.preventDefault(); main.current.focus(); }}>Skip to content</a>
            <aside className="workspace-sidebar">
                <a className="workspace-brand" href="#/overview">
                    <span className="brand-mark">{logoUrl ? <img src={logoUrl} alt="" /> : <Icon name="vigil" size={19} />}</span>
                    <strong>{brand}</strong>
                </a>
                <ServerContext server={server} servers={servers} onSwitchServer={onSwitchServer} />
                <Navigation current={current} scoped={scoped} />
            </aside>
            <div className="workspace-body">
                <header className="workspace-bar">
                    <Button className="icon-btn mobile-menu" variant="ghost" icon="menu" aria-label="Open navigation"
                        aria-expanded={mobileOpen} onClick={() => setMobileOpen(true)} />
                    <div className="workspace-path">
                        <span>{section?.group || brand}</span>
                        <Icon name="chevron" size={12} />
                        <strong>{isServer ? server?.name || 'Server' : section?.label || 'Page not found'}</strong>
                        {serverScoped && !isServer && server && <span className="workspace-path-server" title={server.name}>{server.name}</span>}
                    </div>
                    <div className="workspace-actions">
                        <Status tone={connection === 'connected' ? 'good' : connection === 'reconnecting' ? 'warn' : 'default'}>
                            {FEED_LABELS[connection]}
                        </Status>
                        {session && <span className="workspace-account" title={session.userId ? 'Discord ID ' + session.userId : 'Signed in with dashboard password'}>
                            <Icon name="users" size={14} /> {scoped ? 'Scoped access' : 'Owner access'}
                            {session.userId && <span className="sr-only">Discord ID {session.userId}</span>}
                        </span>}
                        <Button className="icon-btn" variant="ghost" icon="search" aria-label="Find a page" title="Find a page (Ctrl+K)" onClick={() => setPaletteOpen(true)} />
                        <Button className="icon-btn" variant="ghost" icon={theme === 'dark' ? 'moon' : 'moonlit'}
                            aria-label={'Use ' + (theme === 'dark' ? 'light' : 'dark') + ' theme'} onClick={onToggleTheme} />
                        <Button className="icon-btn" variant="ghost" icon="logout" aria-label="Sign out" disabled={signingOut} onClick={logout} />
                    </div>
                </header>
                <main className="main" id="dashboard-main" tabIndex={-1} ref={main}>{children}</main>
            </div>
            {mobileOpen && (
                <Dialog className="mobile-navigation" title={brand} onClose={() => setMobileOpen(false)}>
                    <ServerContext server={server} servers={servers} onSwitchServer={onSwitchServer} />
                    <Navigation current={current} scoped={scoped} onSelect={() => setMobileOpen(false)} />
                </Dialog>
            )}
            <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} navigate={navigate} sections={sections} />
        </div>
    );
}
