import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { PendingChangesContext, SessionContext, WorkspaceContext, useAsync, useHashRoute, useStoredServer } from './lib.js';
import { applyConfig, safeUrl } from './config.js';
import { Shell, SECTION_LABELS } from './components/Shell.jsx';
import BackgroundCanvas from './components/BackgroundCanvas.jsx';
import { AmbientLight, installPointerFX } from './motion.jsx';

import Overview from './screens/Overview.jsx';
import Analytics from './screens/Analytics.jsx';
import Servers from './screens/Servers.jsx';
import Activity from './screens/Activity.jsx';
import Moderation from './screens/Moderation.jsx';
import Insights from './screens/Insights.jsx';
import AutoMod from './screens/AutoMod.jsx';
import ReactionRoles from './screens/ReactionRoles.jsx';
import RoleMenus from './screens/RoleMenus.jsx';
import MemberReports from './screens/MemberReports.jsx';
import AuditLog from './screens/AuditLog.jsx';
import BotActivity from './screens/BotActivity.jsx';
import ServerCompare from './screens/ServerCompare.jsx';
import CmdHeatmap from './screens/CmdHeatmap.jsx';
import Webhooks from './screens/Webhooks.jsx';
import ApiTokens from './screens/ApiTokens.jsx';
import RateLimits from './screens/RateLimits.jsx';
import WarningThresholds from './screens/WarningThresholds.jsx';
import VoicePresence from './screens/VoicePresence.jsx';
import TempVoice from './screens/TempVoice.jsx';
import CustomCommands from './screens/CustomCommands.jsx';
import Tickets from './screens/Tickets.jsx';
import BanAppeals from './screens/BanAppeals.jsx';
import Customize from './screens/Customize.jsx';
import Invites from './screens/Invites.jsx';
import Giveaways from './screens/Giveaways.jsx';
import Reminders from './screens/Reminders.jsx';
import Polls from './screens/Polls.jsx';
import Errors from './screens/Errors.jsx';
import Commands from './screens/Commands.jsx';
import System from './screens/System.jsx';
import Access from './screens/Access.jsx';
import Greetings from './screens/Greetings.jsx';
import Logging from './screens/Logging.jsx';
import ServerDetail from './screens/ServerDetail.jsx';
import ComingSoon from './screens/ComingSoon.jsx';

const SCREENS = {
    overview: Overview,
    analytics: Analytics,
    servers: Servers,
    activity: Activity,
    moderation: Moderation,
    insights: Insights,
    automod: AutoMod,
    'reaction-roles': ReactionRoles,
    'role-menus': RoleMenus,
    'member-reports': MemberReports,
    giveaways: Giveaways,
    reminders: Reminders,
    polls: Polls,
    auditlog: AuditLog,
    'bot-activity': BotActivity,
    'server-compare': ServerCompare,
    'cmd-heatmap': CmdHeatmap,
    webhooks: Webhooks,
    'api-tokens': ApiTokens,
    'rate-limits': RateLimits,
    'warning-thresholds': WarningThresholds,
    'voice-presence': VoicePresence,
    'temp-voice': TempVoice,
    'custom-commands': CustomCommands,
    tickets: Tickets,
    'ban-appeals': BanAppeals,
    settings: Customize,
    invites: Invites,
    errors: Errors,
    commands: Commands,
    system: System,
    access: Access,
    greetings: Greetings,
    logging: Logging,
};

const SERVER_SCREENS = new Set([
    'overview', 'moderation', 'insights', 'automod', 'reaction-roles', 'role-menus',
    'member-reports', 'auditlog', 'webhooks', 'warning-thresholds', 'voice-presence',
    'temp-voice', 'custom-commands', 'tickets', 'ban-appeals', 'invites', 'greetings', 'logging',
]);

function useTheme(configDark) {
    // First paint: the saved dashboard config's darkMode wins over the local
    // toggle's last position, so the two can't disagree after a Customize save.
    const [theme, setTheme] = useState(() => {
        if (configDark === true) return 'dark';
        if (configDark === false) return 'light';
        try {
            return localStorage.getItem('vigil-theme') || 'dark';
        } catch {
            return 'dark';
        }
    });

    useEffect(() => {
        if (configDark === true || configDark === false) {
            setTheme(configDark ? 'dark' : 'light');
        }
    }, [configDark]);

    useEffect(() => {
        document.documentElement.classList.toggle('light-mode', theme === 'light');
        try {
            localStorage.setItem('vigil-theme', theme);
        } catch { /* storage blocked in private/sandboxed mode */ }
    }, [theme]);

    return [theme, () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))];
}

export default function App() {
    const pendingChanges = useRef(new Set()).current;
    const confirmLeave = useCallback(() => !pendingChanges.size || window.confirm('Discard unsaved dashboard changes?'), [pendingChanges]);
    const [route, navigate] = useHashRoute('overview', confirmLeave);

    useEffect(() => {
        function onLeave(event) {
            if (!pendingChanges.size) return;
            event.preventDefault();
            event.returnValue = true;
        }
        window.addEventListener('beforeunload', onLeave);
        return () => window.removeEventListener('beforeunload', onLeave);
    }, [pendingChanges]);

    // Config first (its darkMode seeds the theme), theme next, then the
    // applier runs whenever either changes — it is idempotent, so a theme
    // flip just re-applies the mode-dependent parts (palette, borders).
    const configRequest = useAsync(() => api.get('/api/dash/config').catch(() => null), []);
    const config = configRequest.data;
    const servers = useAsync(() => api.get('/api/servers'), []);
    const session = useAsync(() => api.get('/api/dash/sessions'), []).data;
    const [storedId, choose] = useStoredServer();
    const serverList = Array.isArray(servers.data) ? servers.data : [];
    const selected = serverList.find((server) => server.id === storedId) || serverList[0];
    const serverId = selected?.id || '';
    const configDark = config ? config.darkMode !== false : null;
    const [theme, toggleTheme] = useTheme(configDark);

    useEffect(() => {
        applyConfig(config, theme === 'dark');
    }, [config, theme]);

    installPointerFX({
        cardGlow: config?.cardGlow === true,
        ambientLight: config?.ambientLight === true,
    });

    // One per-server address for the whole detail view: `server/<id>`. It is
    // parameterised, so it can't live in SCREENS (that lookup is id -> screen)
    // and is handled here instead. Vanilla reached the same place by swapping
    // the server list for a detail panel instead of navigating.
    const [, detailId, detailTab] = route.startsWith('server/') ? route.split('/') : [];
    const Screen = Object.hasOwn(SCREENS, route) ? SCREENS[route] : null;
    const displayServer = detailId ? serverList.find((server) => server.id === detailId) : selected;
    const currentSession = session?.sessions?.find((entry) => entry.current);

    useEffect(() => {
        if (detailId && displayServer && storedId !== detailId) choose(detailId);
    }, [detailId, displayServer, storedId, choose]);

    function switchServer(id) {
        if (detailId) {
            navigate('server/' + id);
            return;
        }
        if (confirmLeave()) choose(id);
    }

    useEffect(() => {
        document.title = (detailId ? displayServer?.name || 'Server' : SECTION_LABELS[route] || 'Page not found')
            + ' | ' + (config?.title || 'Vigil');
    }, [route, detailId, displayServer?.name, config?.title]);

    return (
        <WorkspaceContext.Provider value={{ servers, serverId, choose }}>
        <SessionContext.Provider value={session}>
        <PendingChangesContext.Provider value={pendingChanges}>
            <BackgroundCanvas style={config && config.backgroundStyle} />
            {config?.ambientLight === true && <AmbientLight />}
            <Shell route={route} navigate={navigate} theme={theme} onToggleTheme={toggleTheme}
                title={config?.title} logoUrl={safeUrl(config?.logoUrl)}
                servers={servers} server={displayServer} serverScoped={SERVER_SCREENS.has(route)} onSwitchServer={switchServer}
                session={currentSession} scoped={session?.scoped}>
                {Screen ? <Screen key={SERVER_SCREENS.has(route) ? serverId : route}
                    navigate={navigate} config={config} onConfigSaved={configRequest.reload} />
                    : detailId ? <ServerDetail key={route} id={detailId} initialTab={detailTab} navigate={navigate} />
                        : <ComingSoon />}
            </Shell>
        </PendingChangesContext.Provider>
        </SessionContext.Provider>
        </WorkspaceContext.Provider>
    );
}
