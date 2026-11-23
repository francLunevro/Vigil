import { useEffect } from 'react';
import { api } from '../api.js';
import { useAsync, useServers, useServerSelection, num, mb, signed } from '../lib.js';
import { Badge, DateTime, Empty, Icon, Loaded, ServerIcon, Status } from '../components/ui.jsx';

const EVENT_LABELS = { member_join: 'Member joined', member_leave: 'Member left' };

function Readout({ label, value }) {
    return <div><dt>{label}</dt><dd>{value}</dd></div>;
}

function SectionLink({ to, children }) {
    return <a className="section-link" href={'#/' + to}>{children}<Icon name="arrow" size={14} /></a>;
}

function MemberActivity({ events }) {
    return (
        <section className="overview-section">
            <header className="section-heading">
                <div><h2>Recent activity</h2><p>Recorded joins and departures for this server.</p></div>
                <SectionLink to="activity">All servers</SectionLink>
            </header>
            {events.length ? (
                <ol className="activity-ledger">
                    {events.map((event) => (
                        <li key={event.id}>
                            <span className={'event-mark' + (event.type === 'member_join' ? ' event-join' : '')}><Icon name="users" size={15} /></span>
                            <div><strong>{EVENT_LABELS[event.type] || event.type.replaceAll('_', ' ')}</strong>
                                <span>{event.userTag || event.userId || 'Unknown member'}</span></div>
                            <DateTime value={event.time} />
                        </li>
                    ))}
                </ol>
            ) : <Empty title="No member activity recorded" hint="Joins and departures will appear here as Vigil records them." />}
        </section>
    );
}

function Queue({ data }) {
    const entries = [
        { label: 'Open tickets', value: data.openTickets, route: 'tickets', icon: 'ticket' },
        { label: 'Pending appeals', value: data.pendingAppeals, route: 'ban-appeals', icon: 'log' },
    ].filter(({ value }) => Number.isSafeInteger(value));
    return (
        <section className="overview-section queue">
            <header className="section-heading"><div><h2>Staff queue</h2><p>Open work available to this session.</p></div></header>
            <ul className="queue-list">
                {entries.map(({ label, value, route, icon }) => (
                    <li key={route}>
                        <a href={'#/' + route}><Icon name={icon} /><strong>{label}</strong>
                            <Badge tone={value > 0 ? 'warn' : 'default'}>{num(value)}</Badge>
                            <Icon name="arrow" size={14} />
                        </a>
                    </li>
                ))}
            </ul>
            {entries.length > 0 && entries.every(({ value }) => value === 0) && (
                <p className="queue-clear"><Icon name="check" size={15} /> The queue is clear.</p>
            )}
        </section>
    );
}

function Growth({ growth }) {
    const points = growth.snapshots;
    const limit = Math.max(1, ...points.flatMap(({ joins, leaves }) => [joins, leaves]));
    return (
        <section className="overview-section">
            <header className="section-heading">
                <div><h2>Membership</h2><p>Latest daily snapshots and totals since tracking began.</p></div>
                <SectionLink to="insights">Server insights</SectionLink>
            </header>
            {points.length > 0 && (
                <figure className="growth-figure">
                    <div className="growth-bars" aria-hidden="true">
                        {points.map(({ date, joins, leaves }) => (
                            <div className="growth-day" key={date} title={date + ' · ' + joins + ' joined · ' + leaves + ' left'}>
                                <span style={{ '--bar-size': 100 * joins / limit + '%' }} />
                                <span style={{ '--bar-size': 100 * leaves / limit + '%' }} />
                            </div>
                        ))}
                    </div>
                    <figcaption><span>{points[0].date}</span><span>{points.at(-1).date}</span></figcaption>
                    <div className="growth-key"><span>Joined</span><span>Left</span></div>
                    <details className="growth-data"><summary>Daily counts</summary>
                        <ul>{points.map(({ date, joins, leaves }) => <li key={date}>{date} <span>{num(joins)} joined · {num(leaves)} left</span></li>)}</ul>
                    </details>
                </figure>
            )}
            {points.length === 0 && <p className="hint">No daily snapshots recorded yet.</p>}
            <dl className="readouts growth-totals">
                <Readout label="Total joins" value={num(growth.totalJoins)} />
                <Readout label="Total departures" value={num(growth.totalLeaves)} />
                <Readout label="Net change" value={signed(growth.totalJoins - growth.totalLeaves)} />
            </dl>
        </section>
    );
}

function BotStatus({ request, showSystem }) {
    const status = request.data;
    const gateway = status?.online ? String(status.status || '').replace(/^[^A-Za-z]+/, '') || 'Unknown' : 'Unavailable';
    return (
        <section className="overview-section bot-status">
            <header className="section-heading"><div><h2>Bot connection</h2><p>Discord gateway and process status.</p></div></header>
            <Loaded loading={request.loading && !status} error={request.error} errorTitle="Bot status unavailable">
                <div className="gateway-line">
                    <strong>{status?.username || 'Vigil'}</strong>
                    <Status tone={gateway === 'Ready' ? 'good' : 'warn'}>{gateway}</Status>
                </div>
                <dl className="detail-list">
                    <Readout label="Gateway latency" value={status?.online && status.ping >= 0 ? status.ping + ' ms' : '—'} />
                    <Readout label="Uptime" value={status?.uptime || '—'} />
                    {status?.version && <Readout label="Version" value={'v' + status.version} />}
                    {showSystem && status?.memory !== undefined && status.memory !== null && <Readout label="Memory (RSS)" value={mb(status.memory)} />}
                    {showSystem && status?.heapUsed !== undefined && status.heapUsed !== null && <Readout label="Heap used" value={mb(status.heapUsed)} />}
                    {showSystem && status?.nodeVersion && <Readout label="Node.js" value={status.nodeVersion} />}
                </dl>
            </Loaded>
        </section>
    );
}

export default function Overview({ config }) {
    const servers = useServers();
    const [serverId] = useServerSelection();
    const server = servers.data?.find((entry) => entry.id === serverId);
    const widgets = config?.showWidgets || {};
    const status = useAsync(() => widgets.status !== false ? api.get('/api/status') : null, [widgets.status]);
    const summary = useAsync(
        () => serverId ? api.get('/api/server/' + serverId + '/overview') : null,
        [serverId]
    );
    const reminders = useAsync(() => widgets.reminders !== false ? api.get('/api/reminders') : null, [widgets.reminders]);
    const { reload: reloadStatus } = status;
    const { reload: reloadSummary } = summary;
    const interval = Math.max(3, Number.parseInt(config?.refreshInterval, 10) || 5);

    useEffect(() => {
        const timer = window.setInterval(() => {
            if (document.visibilityState !== 'visible') return;
            if (widgets.status !== false) reloadStatus();
            if (serverId) reloadSummary();
        }, interval * 1000);
        return () => window.clearInterval(timer);
    }, [interval, reloadStatus, reloadSummary, serverId, widgets.status]);

    function refresh() {
        servers.reload();
        if (widgets.status !== false) reloadStatus();
        if (serverId) reloadSummary();
        if (widgets.reminders !== false) reminders.reload();
    }

    const data = summary.data;
    return (
        <>
            <header className="overview-heading">
                <div><h1>Overview</h1><p>Server activity and work awaiting staff.</p></div>
                <button className="btn btn-ghost" onClick={refresh} disabled={servers.loading}>
                    <Icon name="refresh" /> {servers.loading ? 'Refreshing…' : 'Refresh'}
                </button>
            </header>

            {server ? (
                <>
                    <div className="server-overview">
                        <div className="server-overview-identity">
                            <ServerIcon key={server.id} server={server} />
                            <div><h2>{server.name}</h2><p>Discord server</p></div>
                        </div>
                        <SectionLink to={'server/' + server.id}>Server details</SectionLink>
                    </div>
                    <dl className="readouts overview-readouts">
                        <Readout label="Members" value={num(data?.memberCount ?? server.memberCount)} />
                        <Readout label="Active cases" value={num(data?.activeCases)} />
                        <Readout label="Open tickets" value={num(data?.openTickets)} />
                        {Number.isSafeInteger(data?.pendingAppeals) && <Readout label="Pending appeals" value={num(data.pendingAppeals)} />}
                    </dl>
                    <Loaded loading={summary.loading && !data} error={summary.error} errorTitle="Server overview unavailable">
                        {data && (
                            <>
                                <div className={'overview-grid' + (widgets.activity === false ? ' overview-grid-single' : '')}>
                                    {widgets.activity !== false && <MemberActivity events={data.activity} />}
                                    <Queue data={data} />
                                </div>
                                {widgets.analytics !== false && <Growth growth={data.growth} />}
                            </>
                        )}
                    </Loaded>
                </>
            ) : (
                <Loaded loading={servers.loading} error={servers.error} errorTitle="Servers unavailable">
                    <Empty title="No servers available" hint="Your dashboard access determines which Discord servers appear here." />
                </Loaded>
            )}

            <div className="overview-grid overview-secondary">
                {widgets.status !== false && <BotStatus request={status} showSystem={widgets.system !== false} />}
                {(widgets.servers !== false || widgets.reminders !== false || widgets.quickActions !== false) && (
                    <section className="overview-section">
                        <header className="section-heading"><div><h2>Dashboard workspace</h2><p>Across the servers available to this session.</p></div></header>
                        <dl className="detail-list">
                            {widgets.servers !== false && <Readout label="Accessible servers" value={num(servers.data?.length)} />}
                            {widgets.reminders !== false && <Readout label="Pending reminders"
                                value={reminders.error ? 'Unavailable' : num(reminders.data?.length)} />}
                        </dl>
                        {widgets.quickActions !== false && <div className="row-actions mt">
                            <SectionLink to="servers">Browse servers</SectionLink>
                            <SectionLink to="auditlog">Audit log</SectionLink>
                        </div>}
                    </section>
                )}
            </div>
        </>
    );
}
