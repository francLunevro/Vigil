import { useState } from 'react';
import { api } from '../api.js';
import { useAsync, useServers, useServerSelection, useTextChannels, useUnsavedChanges } from '../lib.js';
import { Button, Card, DataTable, DateTime, Dialog, Empty, Input, Loaded, PageHeader, Select } from '../components/ui.jsx';
import { useToast } from '../components/Toast.jsx';

function channelLabel(channels, id) {
    const channel = channels?.find((entry) => entry.id === id);
    return channel ? '#' + channel.name : 'Unavailable channel (' + id + ')';
}

function LogRouting({ logging, channels, channelError, path, refreshing, reload }) {
    const [edits, setEdits] = useState({});
    const [busy, setBusy] = useState(false);
    const [feedback, setFeedback] = useState(null);
    const dirty = Object.keys(edits).length > 0;
    useUnsavedChanges(dirty);

    function change(category, patch) {
        setFeedback(null);
        setEdits((previous) => {
            const next = { ...previous };
            const changed = { ...previous[category], ...patch };
            for (const key of Object.keys(changed)) {
                if (changed[key] === logging.perCategory[category][key]) delete changed[key];
            }
            if (Object.keys(changed).length) next[category] = changed;
            else delete next[category];
            return next;
        });
    }

    async function save() {
        if (!dirty || busy || refreshing) return;
        setBusy(true);
        try {
            const categories = Object.entries(edits).map(([category, change]) => ({
                category,
                ...(Object.hasOwn(change, 'channel') ? { channelId: change.channel } : {}),
                ...(Object.hasOwn(change, 'enabled') ? { enabled: change.enabled } : {}),
            }));
            await api.post(path + '/log/config/batch', { categories });
            setEdits({});
            setFeedback({ text: 'Log routing saved.' });
            reload();
        } catch (err) {
            setFeedback({ text: err.message || 'Could not save log routing.', error: true });
        } finally {
            setBusy(false);
        }
    }

    return (
        <Card title="Log routing" icon="log">
            <p className="section-intro">Choose which events Vigil sends and where they are delivered.</p>
            <p className="hint">Default destination: {logging.defaultChannel
                ? channelLabel(channels, logging.defaultChannel) : 'No channel configured'}</p>
            {channelError && <p role="alert" className="result result-bad">Channel choices are unavailable. Refresh to try again.</p>}
            <div className="log-routing-list">
                {Object.entries(logging.perCategory).map(([category, settings]) => {
                    const current = { ...settings, ...edits[category] };
                    const label = category[0].toUpperCase() + category.slice(1);
                    return (
                        <div className="log-row" key={category}>
                            <label className="inline-label">
                                <input type="checkbox" checked={current.enabled !== false} disabled={busy || refreshing}
                                    onChange={(event) => change(category, { enabled: event.target.checked })} />
                                {label}
                            </label>
                            <Select aria-label={label + ' destination'} value={current.channel || ''}
                                disabled={!channels || busy || refreshing} onChange={(event) => change(category, { channel: event.target.value || null })}>
                                <option value="">Default destination</option>
                                {current.channel && !channels?.some((channel) => channel.id === current.channel) && (
                                    <option value={current.channel}>{channelLabel(channels, current.channel)}</option>
                                )}
                                {channels?.map((channel) => <option key={channel.id} value={channel.id}>#{channel.name}</option>)}
                            </Select>
                        </div>
                    );
                })}
            </div>
            <div className="save-line">
                <span role={feedback?.error ? 'alert' : 'status'} className={feedback?.error ? 'inline-error' : ''}>
                    {busy ? 'Saving routing…' : feedback?.text || (dirty ? 'Unsaved changes' : '')}
                </span>
                <div className="row-actions">
                    {dirty && <Button variant="ghost" onClick={() => { setEdits({}); setFeedback(null); }} disabled={busy}>Discard edits</Button>}
                    <Button onClick={save} disabled={!dirty || busy || refreshing}>Save log routing</Button>
                </div>
            </div>
        </Card>
    );
}

function TrackedChannels({ ids, channels, path, refreshing, reload }) {
    const toast = useToast();
    const [busy, setBusy] = useState(false);

    async function update(channelId, mode) {
        if (busy || refreshing) return;
        setBusy(true);
        try {
            await api.post(path + '/log/config', { trackedChannel: channelId, trackedChannels: mode });
            toast('Tracked channels updated');
            reload();
        } catch (err) {
            toast(err.message || 'Could not update tracked channels', true);
        } finally {
            setBusy(false);
        }
    }

    return (
        <Card title="Tracked channels" icon="server" className="mt">
            <p className="section-intro">Vigil retains edits and deletions from these channels for message log search.</p>
            {ids.length ? <ul className="filter-list">{ids.map((id) => (
                <li key={id}>
                    <span>{channelLabel(channels, id)}</span>
                    <Button variant="ghost" disabled={busy || refreshing} onClick={() => update(id, 'remove')}
                        aria-label={'Stop tracking ' + channelLabel(channels, id)}>Stop tracking</Button>
                </li>
            ))}</ul> : <p className="hint">No channels tracked.</p>}
            <div className="form-row mt">
                <Select aria-label="Add a tracked channel" value="" disabled={!channels || busy || refreshing}
                    onChange={(event) => { if (event.target.value) update(event.target.value, 'add'); }}>
                    <option value="">Add a channel…</option>
                    {channels?.filter((channel) => !ids.includes(channel.id)).map((channel) => (
                        <option key={channel.id} value={channel.id}>#{channel.name}</option>
                    ))}
                </Select>
                <Button variant="ghost" disabled={!ids.length || busy || refreshing} onClick={() => {
                    if (window.confirm('Stop tracking all ' + ids.length + ' channels in this server?')) update(null, 'clear');
                }}>Clear tracked channels</Button>
            </div>
        </Card>
    );
}

function MessageSearch({ path }) {
    const [query, setQuery] = useState('');
    const [action, setAction] = useState('');
    const [results, setResults] = useState(null);
    const [error, setError] = useState(null);
    const [searching, setSearching] = useState(false);
    const [selected, setSelected] = useState(null);

    async function search(event) {
        event.preventDefault();
        if (searching) return;
        setSearching(true);
        setError(null);
        try {
            const params = new URLSearchParams({ limit: '50' });
            if (query.trim()) params.set('q', query.trim());
            if (action) params.set('action', action);
            const rows = await api.get(path + '/messages?' + params);
            setResults(Array.isArray(rows) ? rows : []);
        } catch (err) {
            setResults(null);
            setError(err);
        } finally {
            setSearching(false);
        }
    }

    const message = results?.find((entry) => entry.id === selected);

    return (
        <Card title="Message log search" icon="search" className="mt">
            <p className="section-intro">Search recorded edits and deletions. Results are limited to the most recent 50 matches.</p>
            <form className="filter-fields" onSubmit={search}>
                <label>Search messages<Input type="search" placeholder="Message text" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
                <label>Action<Select value={action} onChange={(event) => setAction(event.target.value)}>
                    <option value="">All actions</option><option value="deleted">Deleted</option><option value="edited">Edited</option>
                </Select></label>
                <Button type="submit" disabled={searching}>{searching ? 'Searching…' : 'Search'}</Button>
            </form>
            <Loaded error={error} loading={searching} errorTitle="Could not search message logs">
                {results?.length === 0 && <Empty title="No matching messages" hint="Try a different query or action." />}
                {results?.length > 0 && <DataTable label="Message search results" columns={['Action', 'Author', 'Channel', 'Recorded']}>
                    {results.map((entry) => <tr key={entry.id}>
                        <td><Button variant="ghost" onClick={() => setSelected(entry.id)}>{entry.action === 'deleted' ? 'Deleted' : 'Edited'} message</Button></td>
                        <td>{entry.authorTag || 'Unknown'}</td><td>{entry.channelName ? '#' + entry.channelName : '—'}</td>
                        <td><DateTime value={entry.loggedAt} /></td>
                    </tr>)}
                </DataTable>}
            </Loaded>
            {message && <Dialog title={message.action === 'deleted' ? 'Deleted message' : 'Edited message'} onClose={() => setSelected(null)}>
                <dl className="detail-list">
                    <div><dt>Author</dt><dd>{message.authorTag || 'Unknown'}</dd></div>
                    <div><dt>Channel</dt><dd>{message.channelName ? '#' + message.channelName : '—'}</dd></div>
                    <div><dt>Recorded</dt><dd><DateTime value={message.loggedAt} /></dd></div>
                </dl>
                <h3>Recorded message</h3><p className="record-reason">{message.content || 'No message text recorded.'}</p>
            </Dialog>}
        </Card>
    );
}

export default function Logging() {
    const servers = useServers();
    const [serverId] = useServerSelection();
    const path = '/api/server/' + serverId;
    const detail = useAsync(() => serverId ? api.get(path) : null, [path, serverId], { keepDataOnError: true });
    const channels = useTextChannels(serverId);
    const logging = detail.data?.logging;

    function refresh() {
        detail.reload();
        channels.reload();
    }

    return (
        <>
            <PageHeader title="Logging settings" sub="Manage log destinations, tracked channels and stored messages."
                onRefresh={serverId ? refresh : servers.reload} refreshing={serverId ? detail.loading || channels.loading : servers.loading} />
            {!serverId ? <Loaded loading={servers.loading} error={servers.error} errorTitle="Servers unavailable">
                <Empty title="Select a server" hint="Log routing is configured per server." />
            </Loaded> : (
                <>
                    {logging && detail.error && <p className="result result-bad" role="alert">Log routing could not be refreshed. Your edits are still here.</p>}
                    <Loaded loading={detail.loading && !logging} error={!logging ? detail.error : null} errorTitle="Could not load log routing">
                        {logging && <>
                            <LogRouting logging={logging} channels={channels.data} channelError={channels.error} path={path} refreshing={detail.loading} reload={detail.reload} />
                            <TrackedChannels ids={logging.trackedChannels || []} channels={channels.data} path={path} refreshing={detail.loading} reload={detail.reload} />
                        </>}
                    </Loaded>
                    <MessageSearch path={path} />
                </>
            )}
        </>
    );
}
