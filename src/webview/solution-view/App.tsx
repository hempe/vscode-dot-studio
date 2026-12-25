import React from 'react';
import { SolutionTree } from './components/SolutionTree';
import { Toolbar } from './components/Toolbar';
import { useVsCodeApi } from './hooks/useVsCodeApi';
import { LoadingBar } from '../shared/LoadingBar';
import { blocksVsCodeMenu } from '../shared/altKey';
import { IconThemeContext, IconThemeFonts } from './components/TreeNode/IconThemeContext';
import { t } from '../shared/i18n';
import { iconColorCss } from './iconColors';
import { sendToSolutionBackend } from '../shared/backend';

/** Under the empty view's text: VS Code's walkthrough of this extension (Solution Explorer, F5, NuGet, tests, keys) */
const GettingStartedLink: React.FC = () => (
    <p className="getting-started">
        <a href="#" onClick={event => { event.preventDefault(); sendToSolutionBackend({ type: 'openGettingStarted' }); }}>{t('Getting started')}</a>
    </p>
);


export const App: React.FC = React.memo(() => {
    const { solutionData, loadError, toolbar, toolbarAction, toolbarChoose, loading, refreshing, markers, iconTheme, handleProjectAction, expandNode, collapseNode } = useVsCodeApi();

    // Prevent keyboard events from bubbling to VS Code's main UI
    React.useEffect(() => {
        const preventKeyboardBubbling = (e: KeyboardEvent) => {
            // Alt triggers VS Code's menus (File, Edit, etc.); AltGr/Option characters and anything typed into an input stay
            if (blocksVsCodeMenu(e)) {
                e.preventDefault();
                e.stopPropagation();
            }
        };

        // Capture keyboard events at the document level
        document.addEventListener('keydown', preventKeyboardBubbling, true);
        document.addEventListener('keyup', preventKeyboardBubbling, true);

        return () => {
            document.removeEventListener('keydown', preventKeyboardBubbling, true);
            document.removeEventListener('keyup', preventKeyboardBubbling, true);
        };
    }, []);

    if (loading) {
        return (
            <div className="solution-explorer" style={{ position: 'relative', height: '100vh' }}>
                <LoadingBar visible={true} />
                <div className="loading">{t('Loading the solution...')}</div>
            </div>
        );
    }

    if (!solutionData) {
        // The host asked for the data when the view opened; a failed load says why instead of "No solution found"
        if (loadError) {
            return <div className="error" role="alert">{t('Could not load the solution: {0}', loadError)}</div>;
        }
        // Not an error: a polite status with the message alone (a live region reads all its content again), the link next to it
        return (
            <div className="no-solution-found">
                <div className="error" role="status">{t('No solution found')}</div>
                <GettingStartedLink />
            </div>
        );
    }

    return (
        <IconThemeContext.Provider value={iconTheme}>
            <div className="solution-explorer" style={{ position: 'relative' }}>
                <IconThemeFonts theme={iconTheme} />
                <style>{iconColorCss()}</style>
                <LoadingBar visible={refreshing} />
                <Toolbar state={toolbar} onAction={toolbarAction} onChoose={toolbarChoose} />
                <div className="content">
                    {solutionData.projects.length === 0 && (
                        // An empty folder has no solution yet: offer what the toolbar's menu has, right where the tree would be
                        <div className="no-solution">
                            <p>{t('No solution in this folder')}</p>
                            <div className="no-solution-buttons">
                                <button type="button" className="action primary" onClick={() => toolbarAction('newSolution')}>{t('Create New Project...')}</button>
                                <button type="button" className="action" onClick={() => toolbarAction('openSolution')}>{t('Open Solution...')}</button>
                            </div>
                            <GettingStartedLink />
                        </div>
                    )}
                    <SolutionTree
                        projects={solutionData.projects}
                        onProjectAction={handleProjectAction}
                        onExpandNode={expandNode}
                        onCollapseNode={collapseNode}
                        markers={markers}
                    />
                    {refreshing && (
                        <div className="refresh-indicator" style={{
                            position: 'absolute',
                            bottom: '10px',
                            right: '10px',
                            background: 'var(--vscode-badge-background)',
                            color: 'var(--vscode-badge-foreground)',
                            padding: '4px 8px',
                            borderRadius: '4px',
                            fontSize: '12px',
                            opacity: '0.8'
                        }}>
                            {t('Updating solution...')}
                        </div>
                    )}
                </div>
            </div>
        </IconThemeContext.Provider>
    );
});