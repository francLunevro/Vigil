import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import Login from './Login.jsx';
import { ToastProvider, useToast } from './components/Toast.jsx';
import { LiveProvider, useLive } from './live.jsx';
import './styles.css';
import './operations.css';

// Global reactions to live events (vanilla 02-ui-shell initSSE): message
// deletions/edits toast immediately no matter which screen is open. Screens
// showing live data (Overview, Activity, Tickets) reload via useLiveReload.
function GlobalLiveToasts() {
    const { lastEvent, bump } = useLive();
    const toast = useToast();

    useEffect(() => {
        if (bump === 0 || !lastEvent) return;
        if (lastEvent.type === 'msg_deleted') {
            toast('✉️ Message deleted by ' + ((lastEvent.data && lastEvent.data.authorTag) || 'unknown'));
        } else if (lastEvent.type === 'msg_edited') {
            toast('✏️ Message edited by ' + ((lastEvent.data && lastEvent.data.authorTag) || 'unknown'));
        }
        // toast is stable (useCallback in ToastProvider).
    }, [bump]);

    return null;
}

class RootErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false, message: '' };
    }

    static getDerivedStateFromError(error) {
        return { hasError: true, message: (error && error.message) || 'Unexpected rendering error' };
    }

    render() {
        if (this.state.hasError) {
            return (
                <div style={{ padding: 32, maxWidth: 520, margin: '64px auto', textAlign: 'center', fontFamily: 'system-ui, sans-serif' }}>
                    <h2>Something went wrong</h2>
                    <p style={{ opacity: 0.8 }}>{this.state.message}</p>
                    <button type="button" onClick={() => window.location.reload()}>Reload Dashboard</button>
                </div>
            );
        }
        return this.props.children;
    }
}

// The login page renders without the app shell: before a session exists the
// shell has nothing to show, so /login gets its own minimal React tree (and
// no SSE connection — /api/events would just 401). The server only serves
// this bundle at /login when unauthenticated, so a path check is enough.
const path = window.location.pathname.replace(/\/+$/, '') || '/';
createRoot(document.getElementById('root')).render(
    <React.StrictMode>
        <RootErrorBoundary>
            <ToastProvider>
                {path === '/login' ? <Login /> : <LiveProvider>
                    <GlobalLiveToasts />
                    <App />
                </LiveProvider>}
            </ToastProvider>
        </RootErrorBoundary>
    </React.StrictMode>
);
