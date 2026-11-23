import { useState } from 'react';
import { api } from '../api.js';
import { useAsync, useServerSelection, useServers, useSession } from '../lib.js';
import { Badge, Card, DataTable, DateTime, Dialog, Empty, Button, Input, Loaded, PageHeader, Select } from '../components/ui.jsx';

const SOURCES = {
    all: 'All sources',
    discord: 'Discord audit',
    moderation: 'Vigil moderation',
    messages: 'Message log',
    members: 'Member snapshots',
};

function EventDetails({ event, onClose }) {
    return (
        <Dialog title={event.type} onClose={onClose}>
            <dl className="detail-list">
                <div><dt>Source</dt><dd>{SOURCES[event.source] || event.source || 'Unknown'}</dd></div>
                <div><dt>{event.source === 'messages' ? 'Message author' : 'Actor'}</dt><dd>{event.executorTag || 'Unavailable'}</dd></div>
                <div><dt>{event.source === 'messages' ? 'Channel' : 'Target'}</dt><dd>{event.targetTag || '—'}</dd></div>
                <div><dt>Recorded</dt><dd><DateTime value={event.timestamp} /></dd></div>
            </dl>
            {event.reason && <><h3>Reason</h3><p className="record-reason">{event.reason}</p></>}
            {event.changes?.length > 0 && <><h3>Recorded details</h3><dl className="detail-list">
                {event.changes.map((change, index) => (
                    <div key={index}><dt>{change.key}</dt><dd>{change.old && change.old + ' → '}{change.new || '—'}</dd></div>
                ))}
            </dl></>}
        </Dialog>
    );
}

const TRAIL_LIMIT = 50;
const TRAIL_TYPES = {
    access: 'Access',
    bot: 'Bot settings',
    config: 'Server configuration',
    giveaway: 'Giveaways',
    mod: 'Moderation',
    reminder: 'Reminders',
    rolemenu: 'Role menus',
    staff: 'Staff actions',
    token: 'API tokens',
};

function DashboardTrail() {
    const [page, setPage] = useState(0);
    const [type, setType] = useState('');
    const [selected, setSelected] = useState(null);
    const params = new URLSearchParams({ limit: String(TRAIL_LIMIT + 1), offset: String(page * TRAIL_LIMIT) });
    if (type) params.set('type', type);
    const { data, loading, error, reload } = useAsync(() => api.get('/api/audit-trail?' + params), [page, type]);
    const entries = data?.trails || [];
    const recordedTypes = entries.map((entry) => entry.type).filter(Boolean);
    const filters = [...new Set([...Object.keys(TRAIL_TYPES), ...recordedTypes, ...(type ? [type] : [])])];
    const record = entries.find((entry) => entry.id === selected);
    let details = [];
    if (record?.details) {
        try { details = Object.entries(JSON.parse(record.details) || {}); } catch { /* older records can have unreadable details */ }
    }

    return (
        <Card title="Dashboard changes" icon="sliders" className="mt"
            action={<Button variant="ghost" icon="refresh" onClick={reload} disabled={loading}>Refresh changes</Button>}>
            <p className="section-intro">Administrative actions recorded by Vigil across this dashboard.</p>
            <div className="filter-fields">
                <label>Change type<Select value={type} onChange={(event) => {
                    setType(event.target.value);
                    setPage(0);
                }}>
                    <option value="">All change types</option>
                    {filters.map((key) => <option key={key} value={key}>{Object.hasOwn(TRAIL_TYPES, key) ? TRAIL_TYPES[key] : key}</option>)}
                </Select></label>
            </div>
            <Loaded error={error} loading={loading && !data} empty={entries.length === 0}
                errorTitle="Could not load dashboard changes" emptyHint="No dashboard changes on this page.">
                <DataTable label="Dashboard changes" columns={['Action', 'Actor', 'Server', 'Recorded']}>
                    {entries.slice(0, TRAIL_LIMIT).map((entry) => (
                        <tr key={entry.id}>
                            <td><Button variant="ghost" onClick={() => setSelected(entry.id)}>{entry.action}</Button></td>
                            <td>{entry.user_tag || entry.user_id || 'Dashboard'}</td>
                            <td className="mono">{entry.guild_id || '—'}</td>
                            <td><DateTime value={entry.created_at} /></td>
                        </tr>
                    ))}
                </DataTable>
            </Loaded>
            {(page > 0 || entries.length > TRAIL_LIMIT) && <div className="save-line">
                <span>Page {page + 1}</span><div className="row-actions">
                    <Button variant="ghost" onClick={() => setPage(page - 1)} disabled={page === 0 || loading}>Previous</Button>
                    <Button variant="ghost" onClick={() => setPage(page + 1)} disabled={entries.length <= TRAIL_LIMIT || loading}>Next</Button>
                </div>
            </div>}
            {record && <Dialog title={record.action} onClose={() => setSelected(null)}>
                <dl className="detail-list">
                    <div><dt>Actor</dt><dd>{record.user_tag || record.user_id || 'Dashboard'}</dd></div>
                    <div><dt>Type</dt><dd>{record.type}</dd></div>
                    <div><dt>Server</dt><dd className="mono">{record.guild_id || '—'}</dd></div>
                    <div><dt>Recorded</dt><dd><DateTime value={record.created_at} /></dd></div>
                    {details.map(([key, value]) => <div key={key}><dt>{key.replace(/([a-z])([A-Z])/g, '$1 $2')}</dt>
                        <dd>{Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value : JSON.stringify(value)}</dd></div>)}
                </dl>
            </Dialog>}
        </Card>
    );
}

export default function AuditLog() {
    const servers = useServers();
    const [serverId] = useServerSelection();
    const session = useSession();
    const [source, setSource] = useState('all');
    const [query, setQuery] = useState('');
    const [date, setDate] = useState('');
    const [selected, setSelected] = useState(null);
    const { data, loading, error, reload } = useAsync(
        () => serverId ? api.get('/api/server/' + serverId + '/auditlog?type=' + source + '&limit=60&format=report') : null,
        [serverId, source]
    );
    const events = Array.isArray(data) ? data : data?.entries || [];
    const search = query.trim().toLowerCase();
    const filtered = events.filter((event) => event.type
        && (!search || [event.type, event.executorTag, event.targetTag, event.reason]
            .some((value) => String(value ?? '').toLowerCase().includes(search)))
        && (!date || event.timestamp >= new Date(date + 'T00:00:00').getTime())
    );
    const event = events.find((entry) => entry.id === selected);

    return (
        <>
            <PageHeader title="Audit log" sub="Review events recorded by Discord and Vigil."
                onRefresh={serverId ? reload : servers.reload} refreshing={serverId ? loading : servers.loading} />
            {serverId ? <Card title="Server events" icon="log">
                <p className="section-intro">Search up to 60 recent events from the selected source.</p>
                <div className="filter-fields">
                    <label>Search events<Input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                        placeholder="Event, actor, target or reason" /></label>
                    <label>Source<Select value={source} onChange={(e) => { setSelected(null); setSource(e.target.value); }}>
                        {Object.entries(SOURCES).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
                    </Select></label>
                    <label>Recorded on or after<Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
                </div>
                {data?.discordUnavailable && <p className="result result-warn" role="status">Discord audit entries are unavailable. Check Vigil’s View Audit Log permission or refresh the feed.</p>}
                <Loaded loading={loading && !data} error={error} errorTitle="Could not load server events">
                    {filtered.length ? <DataTable label="Server audit events" columns={['Event', 'Source', 'Actor or author', 'Target or channel', 'Recorded']}>
                        {filtered.map((entry) => (
                            <tr key={entry.id}>
                                <td><Button variant="ghost" onClick={() => setSelected(entry.id)}>{entry.type}</Button></td>
                                <td><Badge>{SOURCES[entry.source] || entry.source}</Badge></td>
                                <td>{entry.executorTag || '—'}</td>
                                <td>{entry.targetTag || '—'}</td>
                                <td><DateTime value={entry.timestamp} /></td>
                            </tr>
                        ))}
                    </DataTable> : !data?.discordUnavailable && <Empty title={events.length ? 'No matching events' : 'No recorded events'}
                        hint={events.length ? 'Change your search or date filter.' : 'Try another source or refresh after new events are recorded.'} />}
                </Loaded>
                {event && <EventDetails event={event} onClose={() => setSelected(null)} />}
            </Card> : <Loaded loading={servers.loading} error={servers.error} errorTitle="Servers unavailable">
                <Empty title="Select a server" hint="Server audit events are scoped to a server." />
            </Loaded>}
            {session?.scoped === false && <DashboardTrail />}
        </>
    );
}
