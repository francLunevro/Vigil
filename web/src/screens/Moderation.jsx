import { useState } from 'react';
import { api } from '../api.js';
import { useAsync, useServers, useServerSelection, useSession, num } from '../lib.js';
import { Badge, Button, Card, DataTable, DateTime, Dialog, Empty, Input, Loaded, PageHeader, Select } from '../components/ui.jsx';

const tone = (action) => ['ban', 'kick', 'tempban'].includes(action) ? 'bad'
    : ['warn', 'timeout'].includes(action) ? 'warn' : 'default';

function CaseDetails({ record, onClose }) {
    return (
        <Dialog title={'Case #' + record.caseNumber} onClose={onClose}>
            <dl className="detail-list">
                <div><dt>Action</dt><dd><Badge tone={tone(record.actionType)}>{record.actionType}</Badge></dd></div>
                <div><dt>Target user</dt><dd className="mono">{record.userId || 'Unknown'}</dd></div>
                <div><dt>Moderator</dt><dd>{record.moderatorTag || 'Unknown'}</dd></div>
                <div><dt>Status</dt><dd>{record.active ? 'Active' : 'Closed'}</dd></div>
                <div><dt>Recorded</dt><dd><DateTime value={record.createdAt} /></dd></div>
            </dl>
            <h3>Reason excerpt</h3>
            <p className="record-reason">{record.reason || 'No reason recorded.'}</p>
        </Dialog>
    );
}

function Cases({ records }) {
    const [query, setQuery] = useState('');
    const [action, setAction] = useState('');
    const [status, setStatus] = useState('');
    const [date, setDate] = useState('');
    const [selected, setSelected] = useState('');
    const q = query.trim().replace(/^#/, '').toLowerCase();
    const types = [...new Set(records.map((record) => record.actionType))];
    const filtered = records.filter((record) =>
        (!q || [record.caseNumber, record.userId, record.moderatorTag, record.reason]
            .some((value) => String(value ?? '').toLowerCase().includes(q)))
        && (!action || record.actionType === action)
        && (!status || record.active === (status === 'active'))
        && (!date || (record.createdAt && record.createdAt >= new Date(date + 'T00:00:00').getTime()))
    );
    const detail = records.find((record) => record.id === selected);

    return (
        <Card title="Recent cases" icon="log">
            <p className="section-intro">Search and filter the 15 most recent cases for this server.</p>
            <div className="filter-fields">
                <label>Search cases<Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Case number, user ID, moderator or reason" /></label>
                <label>Action<Select value={action} onChange={(event) => setAction(event.target.value)}>
                    <option value="">All actions</option>
                    {types.map((type) => <option key={type} value={type}>{type}</option>)}
                </Select></label>
                <label>Status<Select value={status} onChange={(event) => setStatus(event.target.value)}>
                    <option value="">All statuses</option><option value="active">Active</option><option value="closed">Closed</option>
                </Select></label>
                <label>Recorded on or after<Input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
            </div>
            {filtered.length ? (
                <DataTable label="Recent moderation cases" columns={['Case', 'Target', 'Moderator', 'Status', 'Recorded']}>
                    {filtered.map((record) => (
                        <tr key={record.id}>
                            <td><Button variant="ghost" onClick={() => setSelected(record.id)}>Case #{record.caseNumber}</Button>
                                <span className="record-meta"><Badge tone={tone(record.actionType)}>{record.actionType}</Badge></span></td>
                            <td className="mono">{record.userId || 'Unknown'}</td>
                            <td>{record.moderatorTag || 'Unknown'}</td>
                            <td>{record.active ? 'Active' : 'Closed'}</td>
                            <td><DateTime value={record.createdAt} /></td>
                        </tr>
                    ))}
                </DataTable>
            ) : <Empty title={records.length ? 'No cases match these filters' : 'No recent cases'}
                hint={records.length ? 'Change a filter or search for another member.' : 'Moderation cases will appear as actions are recorded.'} />}
            {detail && <CaseDetails record={detail} onClose={() => setSelected('')} />}
        </Card>
    );
}

export default function Moderation() {
    const servers = useServers();
    const [serverId] = useServerSelection();
    const session = useSession();
    const { data, loading, error, reload } = useAsync(
        () => serverId ? api.get('/api/server/' + serverId + '/modstats') : null,
        [serverId]
    );

    return (
        <>
            <PageHeader title="Moderation cases" sub="Review actions and warnings for the selected server."
                onRefresh={serverId ? reload : servers.reload} refreshing={serverId ? loading : servers.loading} />
            {!serverId ? <Loaded loading={servers.loading} error={servers.error} errorTitle="Servers unavailable">
                <Empty title="Select a server" hint="Moderation cases belong to individual servers." />
            </Loaded> : (
                <Loaded loading={loading && !data} error={error} errorTitle="Could not load moderation cases">
                    {data && (
                        <>
                            <div className="case-summary">
                                <dl className="readouts growth-totals">
                                    <div><dt>Total cases</dt><dd>{num(data.total)}</dd></div>
                                    <div><dt>Active cases</dt><dd>{num(data.active)}</dd></div>
                                </dl>
                                <a className="btn btn-ghost" href={'#/server/' + serverId + '/modtools'}>
                                    {session?.scoped === false ? 'Open moderation tools' : 'Look up a member'}
                                </a>
                            </div>
                            <Cases records={data.recent || []} />
                            <div className="grid grid-2 mt">
                                <Card title="Actions by type" icon="shield">
                                    {data.byType?.length ? data.byType.map((entry) => (
                                        <div className="kv" key={entry.action}><span>{entry.action}</span><strong>{num(entry.count)}</strong></div>
                                    )) : <p className="hint">No actions recorded.</p>}
                                </Card>
                                <Card title="Members with the most warnings" icon="users">
                                    {data.topWarned?.length ? data.topWarned.map((member) => (
                                        <div className="kv" key={member.userId}><span>{member.tag || member.userId}</span><strong>{num(member.count)}</strong></div>
                                    )) : <p className="hint">No warnings recorded.</p>}
                                </Card>
                            </div>
                        </>
                    )}
                </Loaded>
            )}
        </>
    );
}
