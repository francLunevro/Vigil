import { useState } from 'react';
import { api } from '../api.js';
import { useAsync, useServers, useServerSelection, useUnsavedChanges } from '../lib.js';
import { Badge, Button, Card, Empty, Input, Loaded, PageHeader, Select } from '../components/ui.jsx';
import { useToast } from '../components/Toast.jsx';

const RULES = [
    { key: 'spam', label: 'Message spam', description: 'Triggers once someone reaches the message limit within the time window.', threshold: 'Messages', window: true },
    { key: 'mentions', label: 'Mass mentions', description: 'Triggers when a message exceeds the mention limit.', threshold: 'Mention limit' },
    { key: 'caps', label: 'Excessive capitals', description: 'Triggers when the share of uppercase letters exceeds the limit.', threshold: 'Uppercase limit (%)', max: 100 },
    { key: 'words', label: 'Words and regex', description: 'Checks the word and regex lists. Each matching filter can set its own action.' },
    { key: 'links', label: 'Links', description: 'Blocks HTTP and HTTPS links unless they match an allowed fragment.' },
];
const ACTIONS = { warn: 'Send warning DM', delete: 'Delete message', timeout: 'Delete and time out', kick: 'Delete and kick' };
const FILTERS = [
    { key: 'words', label: 'Blocked words and phrases', hint: 'Requires the Words and regex rule.' },
    { key: 'regex', label: 'Regular expressions', hint: 'Requires the Words and regex rule.' },
    { key: 'links', label: 'Allowed link fragments', hint: 'An empty list blocks all HTTP and HTTPS links while the Links rule is enabled.' },
];

function RuleEditor({ meta, stored, serverId, reload }) {
    const [draft, setDraft] = useState(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);
    const rule = draft || stored;
    const usesFilterActions = meta.key === 'words';
    useUnsavedChanges(Boolean(draft));

    function set(field, value) {
        setDraft({ ...rule, [field]: value });
        setSaved(false);
    }

    async function save(event) {
        event.preventDefault();
        if (saving || !draft) return;
        setSaving(true);
        setError('');
        try {
            await api.post('/api/server/' + serverId + '/automod/rules', {
                ruleType: meta.key,
                config: {
                    ...draft,
                    threshold: Number(draft.threshold),
                    time_window: Number(draft.time_window),
                    duration: usesFilterActions || draft.action === 'timeout' ? Number(draft.duration ?? 600_000) : draft.duration,
                },
            });
            setDraft(null);
            setSaved(true);
            reload();
        } catch (err) {
            setError(err.message || 'Rule could not be saved.');
        } finally {
            setSaving(false);
        }
    }

    return (
        <details className="rule-editor">
            <summary>
                <span><strong>{meta.label}</strong><span>{meta.description}</span></span>
                <Badge tone={stored.enabled ? 'good' : 'default'}>{stored.enabled ? 'Enabled' : 'Disabled'}</Badge>
                {draft && <span className="rule-dirty">Unsaved</span>}
            </summary>
            <form onSubmit={save} aria-label={meta.label + ' rule'}>
                <fieldset disabled={saving} className="plain-fieldset">
                    <legend className="sr-only">{meta.label} settings</legend>
                    <label className="inline-label"><input type="checkbox" checked={!!rule.enabled}
                        onChange={(event) => set('enabled', event.target.checked)} /> Enable {meta.label.toLowerCase()}</label>
                    <div className="filter-fields">
                        {!usesFilterActions && <label>Action<Select value={rule.action} onChange={(event) => set('action', event.target.value)}>
                            {Object.entries(ACTIONS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                        </Select></label>}
                        {meta.threshold && <label>{meta.threshold}<Input type="number" min="1" max={meta.max} required value={rule.threshold}
                            onChange={(event) => set('threshold', event.target.value)} /></label>}
                        {meta.window && <label>Window (seconds)<Input type="number" min="1" required value={rule.time_window}
                            onChange={(event) => set('time_window', event.target.value)} /></label>}
                        {(usesFilterActions || rule.action === 'timeout') && <label>Timeout (seconds)<Input type="number" min="1" max="2419200" required
                            value={rule.duration === '' ? '' : (rule.duration ?? 600_000) / 1000}
                            onChange={(event) => set('duration', event.target.value === '' ? '' : Number(event.target.value) * 1000)} /></label>}
                    </div>
                    {usesFilterActions && <p className="hint">This duration applies to filters configured to time out a member.</p>}
                </fieldset>
                {error && <p className="result result-bad" role="alert">{error}</p>}
                <div className="save-line">
                    <span role="status">{saving ? 'Saving rule…' : draft ? 'Unsaved changes' : saved ? 'Rule saved' : ''}</span>
                    <div className="row-actions">
                        {draft && <Button variant="ghost" disabled={saving} onClick={() => { setDraft(null); setError(''); }}>Discard edits</Button>}
                        <Button type="submit" disabled={!draft || saving}>Save rule</Button>
                    </div>
                </div>
            </form>
        </details>
    );
}

function FilterList({ type, items, path, reload }) {
    const [value, setValue] = useState('');
    const [action, setAction] = useState('delete');
    const [busy, setBusy] = useState(false);
    const toast = useToast();

    async function update(method, pattern) {
        if (!pattern || busy) return;
        setBusy(true);
        try {
            await api[method](path, { filterType: type.key, pattern, ...(method === 'post' ? { action } : {}) });
            if (method === 'post') setValue('');
            toast(method === 'post' ? 'Filter added' : 'Filter removed');
            reload();
        } catch (err) {
            toast(err.message || 'Filter could not be updated.', true);
        } finally {
            setBusy(false);
        }
    }

    return (
        <Card title={type.label} className="mt">
            <p className="section-intro">{type.hint}</p>
            <form className="filter-fields" onSubmit={(event) => { event.preventDefault(); update('post', value.trim()); }}>
                <label>Pattern<Input required value={value} onChange={(event) => setValue(event.target.value)} /></label>
                {type.key !== 'links' && <label>On match<Select value={action} onChange={(event) => setAction(event.target.value)}>
                    {Object.entries(ACTIONS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                </Select></label>}
                <Button type="submit" disabled={busy}>Add filter</Button>
            </form>
            {items.length ? <ul className="filter-list">{items.map((filter) => (
                <li key={filter.pattern}><code>{filter.pattern}</code>
                    {type.key !== 'links' && <span>{ACTIONS[filter.action] || filter.action}</span>}
                    <Button variant="ghost" aria-label={'Remove ' + filter.pattern} disabled={busy} icon="close"
                        onClick={() => update('del', filter.pattern)} /></li>
            ))}</ul> : <p className="hint">No filters configured.</p>}
        </Card>
    );
}

function Coverage({ data }) {
    const settings = data.channelSettings || {};
    const kinds = [
        ['Included channels', settings.includedChannels, data.channels, 'All channels are eligible.'],
        ['Excluded channels', settings.excludedChannels, data.channels, 'No channels excluded.'],
        ['Exempt roles', settings.whitelistedRoles, data.roles, 'No roles exempt.'],
    ];
    return (
        <Card title="Rule coverage" icon="sliders" className="mt">
            <p className="section-intro">If included channels are set, only those channels are checked. Otherwise, excluded channels are skipped. Role exemptions apply in either case.</p>
            <dl className="detail-list">
                {kinds.map(([label, ids, entries, empty]) => (
                    <div key={label}><dt>{label}</dt><dd>{ids?.length
                        ? ids.map((id) => entries?.find((entry) => entry.id === id)?.name || 'Unavailable (' + id + ')').join(', ') : empty}</dd></div>
                ))}
            </dl>
        </Card>
    );
}

export default function AutoMod() {
    const servers = useServers();
    const [serverId] = useServerSelection();
    const path = '/api/server/' + serverId + '/automod';
    const { data, loading, error, reload } = useAsync(
        () => serverId ? api.get(path) : null, [path, serverId], { keepDataOnError: true }
    );

    return (
        <>
            <PageHeader title="Automod" sub="Configure how Vigil responds to messages in the selected server."
                onRefresh={serverId ? reload : servers.reload} refreshing={serverId ? loading : servers.loading} />
            {!serverId ? <Loaded loading={servers.loading} error={servers.error} errorTitle="Servers unavailable">
                <Empty title="Select a server" hint="Each server has its own automod rules." />
            </Loaded> : <Loaded loading={loading && !data} error={!data ? error : null} errorTitle="Could not load automod">
                {data && <>
                    {error && <p className="result result-bad" role="alert">Automod could not be refreshed. Your edits are still here.</p>}
                    <Card title="Detection rules" icon="shield">
                        <p className="section-intro">Expand a rule to review its thresholds and response.</p>
                        <div className="rule-list">
                            {RULES.filter((rule) => data.rules?.[rule.key]).map((rule) => (
                                <RuleEditor key={rule.key} meta={rule} stored={data.rules[rule.key]} serverId={serverId} reload={reload} />
                            ))}
                        </div>
                    </Card>
                    <Coverage data={data} />
                    {FILTERS.map((type) => <FilterList key={type.key} type={type}
                        items={data.filters?.[type.key] || []} path={path + '/filters'} reload={reload} />)}
                </>}
            </Loaded>}
        </>
    );
}
