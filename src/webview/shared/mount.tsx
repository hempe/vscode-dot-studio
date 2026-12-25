import React from 'react';
import { createRoot } from 'react-dom/client';
import { t } from './i18n';
import { trackScrolling } from './scrollbarFade';

const ISSUES = 'https://github.com/hempe/vscode-dot-studio/issues';

/** What a view shows instead of nothing when it fails: the error, and what to do */
const Failure: React.FC<{ message: string }> = ({ message }) => (
    <div role="alert" style={{ padding: '12px 16px', color: 'var(--vscode-foreground)', fontFamily: 'var(--vscode-font-family)' }}>
        <p style={{ margin: '0 0 8px', fontWeight: 600 }}>{t('This view could not be shown.')}</p>
        <pre style={{ whiteSpace: 'pre-wrap', margin: '0 0 8px', color: 'var(--vscode-errorForeground)' }}>{message}</pre>
        <p style={{ margin: 0 }}>
            {t('Reload the window (Developer: Reload Window) to try again. If it happens again, please report it:')}{' '}
            <a href={ISSUES}>{ISSUES}</a>
        </p>
    </div>
);

/** A render error of the app: the failure instead of a blank view */
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error?: Error }> {
    state: { error?: Error } = {};

    static getDerivedStateFromError(error: Error) {
        return { error };
    }

    componentDidCatch(error: Error) {
        console.error('The view failed to render:', error);
    }

    render() {
        return this.state.error ? <Failure message={this.state.error.message} /> : this.props.children;
    }
}

/**
 * Starts a webview: the app in `#root`, inside an error boundary, so a failure shows what went wrong instead of a blank view
 * (every `index.tsx` uses this; a test checks it). An error outside rendering (a script that did not load, an exception before
 * the first render) shows the same message while the view is still empty.
 */
export function mount(app: React.ReactElement): void {
    const container = document.getElementById('root');
    if (!container) {
        return;
    }
    const root = createRoot(container);
    const showIfEmpty = (message: string) => {
        if (!container.hasChildNodes()) {
            root.render(<Failure message={message} />);
        }
    };
    window.addEventListener('error', event => showIfEmpty(event.message));
    window.addEventListener('unhandledrejection', event => showIfEmpty(String(event.reason?.message ?? event.reason)));
    trackScrolling();
    root.render(<ErrorBoundary>{app}</ErrorBoundary>);
}
