import React from 'react';
import { t } from './i18n';

interface LoadingBarProps {
    visible: boolean;
    className?: string;
}

// The moving part is the track's background, not a box of its own: a box moved by a transform past the track's edge made the track's
// content wider than the page (a horizontal overflow, check-ui-polish on Windows while a tab still loaded). The keyframes come with the
// bar: they were only in the NuGet manager's page, so the Solution Explorer's bar never moved into view. Percentages of
// background-position are of (track width - 120 px): -120px starts left of the track, calc(100% + 120px) ends right of it.
const KEYFRAMES = '@keyframes loading-progress { from { background-position: -120px 0; } to { background-position: calc(100% + 120px) 0; } }';

/**
 * Shared loading progress bar component with VS Code styling
 * Used across different webview components for consistent loading indicators
 */
export const LoadingBar: React.FC<LoadingBarProps> = ({ visible, className }) => {
    return (
        <div
            className={className}
            style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: 0,
                overflow: 'visible',
                pointerEvents: 'none'
            }}
        >
            {visible && (
                <>
                    <style>{KEYFRAMES}</style>
                    <div style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        right: 0,
                        height: '1px',
                        overflow: 'hidden',
                        backgroundImage: 'linear-gradient(var(--vscode-progressBar-background), var(--vscode-progressBar-background))',
                        backgroundRepeat: 'no-repeat',
                        backgroundSize: '120px 1px',
                        backgroundPosition: '-120px 0',
                        animation: 'loading-progress 2.5s linear infinite'
                    }}></div>
                </>
            )}
        </div>
    );
};

interface LoadingMessageProps {
    loading: boolean;
    message?: string;
    emptyMessage?: string;
    noResultsMessage?: string;
    searchTerm?: string;
    hasResults?: boolean;
    className?: string;
}

/**
 * Shared loading message component for consistent feedback
 */
export const LoadingMessage: React.FC<LoadingMessageProps> = ({
    loading,
    message = t("Loading..."),
    emptyMessage = t("No items to display"),
    noResultsMessage,
    searchTerm,
    hasResults,
    className
}) => {
    const getDisplayMessage = () => {
        if (loading) return message;

        if (searchTerm && !hasResults) {
            return noResultsMessage || t('No results found for "{0}"', searchTerm);
        }

        return emptyMessage;
    };

    return (
        <div
            className={className}
            style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '40px 20px',
                color: 'var(--vscode-descriptionForeground)',
                fontSize: '14px'
            }}
        >
            {getDisplayMessage()}
        </div>
    );
};