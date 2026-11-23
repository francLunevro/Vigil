import { useEffect, useState } from 'react';
import { api } from './api.js';
import { safeUrl } from './config.js';
import { Icon } from './components/ui.jsx';

// ──────────────────── Login page ────────────────────
// Mounted by main.jsx when the path is /login — before a session exists the
// dashboard shell has nothing to show, so this renders without App/Shell.
export default function Login() {
    const [mode, setMode] = useState('password');
    const [password, setPassword] = useState('');
    const [discordId, setDiscordId] = useState('');
    const [accessToken, setAccessToken] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [dark, setDark] = useState(() => {
        try { return localStorage.getItem('loginTheme') !== 'light'; } catch { return true; }
    });
    const [branding, setBranding] = useState(null);

    // Theme (separate storage key from the dashboard, same as vanilla).
    useEffect(() => {
        document.body.classList.toggle('light-login', !dark);
    }, [dark]);

    // Branding is public (/api/branding) — accent, title, logo, favicon.
    useEffect(() => {
        fetch('/api/branding').then((r) => (r.ok ? r.json() : null)).then((b) => {
            if (!b) return;
            setBranding(b);
            if (b.title) document.title = b.title + ' — Sign In';
            if (b.accentColor && /^#[0-9a-fA-F]{6}$/.test(b.accentColor)) {
                const r = parseInt(b.accentColor.slice(1, 3), 16);
                const g = parseInt(b.accentColor.slice(3, 5), 16);
                const bl = parseInt(b.accentColor.slice(5, 7), 16);
                document.documentElement.style.setProperty('--accent', b.accentColor);
                document.documentElement.style.setProperty('--accent-rgb', r + ',' + g + ',' + bl);
            }
            if (b.faviconUrl && ( /^https:\/\//.test(b.faviconUrl) || /^\/uploads\//.test(b.faviconUrl))) {
                let link = document.querySelector('link[rel="icon"]');
                if (!link) {
                    link = document.createElement('link');
                    link.rel = 'icon';
                    document.head.appendChild(link);
                }
                link.href = b.faviconUrl;
            }
        })
        // Branding is decorative — defaults are fine offline.
        .catch(() => null);
    }, []);

    // Clear credentials on bfcache restore (security, same as vanilla).
    useEffect(() => {
        const onPageShow = () => { setPassword(''); setDiscordId(''); setAccessToken(''); };
        window.addEventListener('pageshow', onPageShow);
        return () => window.removeEventListener('pageshow', onPageShow);
    }, []);

    function switchMode(m) {
        setMode(m);
        setError('');
    }

    async function submit(e) {
        e.preventDefault();
        if (busy) return;
        setError('');
        setBusy(true);
        try {
            const body = mode === 'password'
                ? { password }
                : { discordId, accessToken };
            const d = await api.post('/api/login', body);
            if (d && d.success) {
                window.location.href = '/';
                return;
            }
            setError('Invalid ' + (mode === 'password' ? 'password' : 'credentials') + '.');
        } catch (err) {
            if (err.status === 429) setError('Too many attempts. Wait a minute and try again.');
            else if (err.status === 401 || err.status === 403) setError('Invalid ' + (mode === 'password' ? 'password' : 'credentials') + '.');
            else setError('Sign-in could not be completed. Try again.');
        } finally {
            setBusy(false);
        }
    }

    const logo = safeUrl(branding?.logoUrl);

    return (
        <main className="login-page">
            <button type="button" className="icon-btn login-theme" aria-label={dark ? 'Use light theme' : 'Use dark theme'}
                onClick={() => {
                    const next = !dark;
                    setDark(next);
                    try { localStorage.setItem('loginTheme', next ? 'dark' : 'light'); } catch { /* private mode */ }
                }}>
                <Icon name={dark ? 'moon' : 'moonlit'} />
            </button>

            <div className="login-card">
                <div className="login-brand">
                    <span className="brand-mark">{logo ? <img src={logo} alt="" /> : <Icon name="vigil" size={20} />}</span>
                    <strong>{branding?.title || 'Vigil'}</strong>
                </div>
                <h1>Sign in</h1>

                <div className="login-tabs">
                    <button type="button" className={mode === 'password' ? 'active' : ''} aria-pressed={mode === 'password'} disabled={busy} onClick={() => switchMode('password')}>Password</button>
                    <button type="button" className={mode === 'discord' ? 'active' : ''} aria-pressed={mode === 'discord'} disabled={busy} onClick={() => switchMode('discord')}>Discord ID</button>
                </div>
                <p className="login-hint">
                    {mode === 'password'
                        ? 'Enter your password to sign in.'
                        : 'Use the Discord user ID and access token granted by the bot owner.'}
                </p>

                <form onSubmit={submit}>
                    {mode === 'password' ? (
                        <div className="login-field">
                            <label htmlFor="login-password">Password</label>
                            <input id="login-password" type="password" required
                                value={password} onChange={(e) => setPassword(e.target.value)}
                                placeholder="Enter dashboard password…"
                                autoComplete="current-password" />
                        </div>
                    ) : (
                        <>
                            <div className="login-field">
                                <label htmlFor="login-discord-id">Discord user ID</label>
                                <input id="login-discord-id" type="text" value={discordId}
                                    onChange={(e) => setDiscordId(e.target.value)}
                                    placeholder="Paste your Discord user ID" autoComplete="username" inputMode="numeric" required />
                            </div>
                            <div className="login-field">
                                <label htmlFor="login-token">Access token</label>
                                <input id="login-token" type="password" value={accessToken}
                                    onChange={(e) => setAccessToken(e.target.value)}
                                    placeholder="Paste the access token from the bot" autoComplete="current-password" required />
                            </div>
                        </>
                    )}

                    <button type="submit" className="btn btn-primary login-btn" disabled={busy}>
                        {busy ? 'Signing in…' : 'Sign in'}
                    </button>
                    {error && <div className="login-error" role="alert">{error}</div>}
                </form>

            </div>
        </main>
    );
}
