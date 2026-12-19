import React, { useEffect, useMemo, useState } from 'react';
import type { OptionOrigin, OptionScope, OptionSetting, OptionsMessage, OptionsRequest, OptionsState } from '../../types/options';
import { optionValue, pageTree, type PageNode } from '../../services/options/optionsCatalog';
import { Select } from '../shared/Select';
import { t } from '../shared/i18n';
import { Markdown } from './Markdown';

export interface OptionsApi {
    postMessage(message: OptionsRequest): void;
}

// Visual Studio's Tools > Options: pages in a tree on the left, the page's options on the right, in VS Code's theme colours
const CSS = `
.op-header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 24px; margin: 16px 0 4px; }
.op-header h1 { margin: 0; }
.op-scope { display: flex; align-items: center; gap: 14px; color: var(--vscode-descriptionForeground); }
.op-scope label { display: inline-flex; align-items: center; gap: 4px; color: var(--vscode-foreground); }
.op-scope input:disabled + span { opacity: 0.5; }
.op-intro { margin: 4px 0 12px; color: var(--vscode-descriptionForeground); }
.op-layout { display: grid; grid-template-columns: 230px minmax(0, 1fr); gap: 24px; align-items: start; margin-top: 12px; }
.op-tree { list-style: none; margin: 0; padding: 0 8px 0 0; position: sticky; top: 8px; border-right: 1px solid var(--vscode-panel-border); }
.op-tree ul { list-style: none; margin: 0; padding: 0; }
.op-tree [role=treeitem] > .op-row { display: block; width: 100%; text-align: left; padding: 4px 8px; border: none; border-left: 2px solid transparent; background: none; color: inherit; font: inherit; cursor: pointer; }
.op-tree .op-row:hover { background: var(--vscode-list-hoverBackground); }
.op-tree [aria-selected=true] > .op-row { border-left-color: var(--vscode-focusBorder); background: var(--vscode-list-inactiveSelectionBackground); color: var(--vscode-list-inactiveSelectionForeground, inherit); font-weight: 600; }
.op-tree .op-row:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
.op-page h2 { font-size: 1.1em; font-weight: 600; margin: 4px 0 8px; padding-bottom: 4px; border-bottom: 1px solid var(--vscode-settings-headerBorder, var(--vscode-panel-border)); }
.op-setting { padding: 10px 0; border-bottom: 1px solid var(--vscode-widget-border, transparent); }
.op-title { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; font-weight: 600; }
.op-title label { display: inline-flex; align-items: center; gap: 6px; }
.op-key { display: block; font-family: var(--vscode-editor-font-family); font-size: 0.85em; color: var(--vscode-descriptionForeground); margin-top: 2px; }
.op-badge { font-size: 0.8em; font-weight: normal; padding: 1px 7px; border-radius: 9px; border: 1px solid var(--vscode-panel-border); color: var(--vscode-descriptionForeground); white-space: nowrap; }
.op-badge.origin-user, .op-badge.origin-workspace { background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); border-color: transparent; }
.op-description { color: var(--vscode-descriptionForeground); font-size: 0.95em; line-height: 1.4; margin: 4px 0; max-width: 820px; }
.op-description p { margin: 4px 0; }
.op-description code { font-family: var(--vscode-editor-font-family); }
.op-control { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin-top: 4px; }
.op-control .op-select { width: 260px; }
.op-control input[type=number], .op-control input[type=text] { width: 260px; }
.op-choice { color: var(--vscode-descriptionForeground); font-size: 0.9em; }
.op-note { font-size: 0.9em; color: var(--vscode-editorWarning-foreground, var(--vscode-descriptionForeground)); margin-top: 4px; }
.op-links { display: flex; gap: 14px; margin-top: 6px; font-size: 0.9em; }
button.link { background: none; border: none; padding: 0; font: inherit; color: var(--vscode-textLink-foreground); cursor: pointer; }
button.link:hover { text-decoration: underline; color: var(--vscode-textLink-activeForeground, var(--vscode-textLink-foreground)); }
button.link:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
`;

const ORIGINS: Record<OptionOrigin, string> = { default: 'Default', user: 'User', workspace: 'Workspace' };

/** The pages that hold settings, in the tree's order (the leaves) */
function leaves(nodes: readonly PageNode[]): PageNode[] {
    return nodes.flatMap(node => node.children.length ? leaves(node.children) : [node]);
}

const displayed = (value: unknown) => value === null || value === undefined ? '' : String(value);

/** Whether a number fits the setting's schema (whole number, minimum, maximum), as VS Code's settings editor checks it */
const fitsNumber = (setting: OptionSetting, number: number) => Number.isFinite(number)
    && (!setting.integer || Number.isInteger(number))
    && (setting.minimum === undefined || number >= setting.minimum)
    && (setting.maximum === undefined || number <= setting.maximum);

/** A number or text box: written on Enter or when it loses the focus, if it changed; a number the setting does not take is refused */
const TextField: React.FC<{ setting: OptionSetting; value: unknown; disabled: boolean; onCommit(value: unknown): void }> = ({ setting, value, disabled, onCommit }) => {
    const [draft, setDraft] = useState(displayed(value));
    useEffect(() => setDraft(displayed(value)), [value]);
    const commit = (input: HTMLInputElement) => {
        // Text that is not a number: the box reports '' as for an empty box, but nothing was emptied (#54)
        if (setting.control === 'number' && input.validity?.badInput) {
            setDraft(displayed(value));
            return;
        }
        if (draft === displayed(value)) {
            return;
        }
        if (setting.control === 'string') {
            onCommit(draft);
            return;
        }
        if (draft.trim() === '') {
            onCommit(setting.nullable ? null : setting.default);
            return;
        }
        const number = Number(draft);
        if (fitsNumber(setting, number)) {
            onCommit(number);
        } else {
            // Refused: the box shows the setting's value again, not one that was not written (#54)
            setDraft(displayed(value));
        }
    };
    return (
        <input id={`setting-${setting.key}`} type={setting.control === 'number' ? 'number' : 'text'} value={draft} disabled={disabled}
            min={setting.minimum} max={setting.maximum} step={setting.integer ? 1 : undefined} placeholder={setting.nullable ? t('(not set)') : undefined}
            onChange={event => setDraft(event.target.value)} onBlur={event => commit(event.currentTarget)}
            onKeyDown={event => {
                if (event.key === 'Enter') {
                    commit(event.currentTarget);
                } else if (event.key === 'Escape') {
                    setDraft(displayed(value));
                }
            }} />
    );
};

const Setting: React.FC<{ setting: OptionSetting; scope: OptionScope; post(request: OptionsRequest): void }> = ({ setting, scope, post }) => {
    const shown = optionValue(setting.inspect, scope);
    const locked = scope === 'workspace' && setting.userOnly;
    const title = t(setting.title);
    const id = `setting-${setting.key}`;
    const set = (value: unknown) => post({ type: 'set', key: setting.key, value, scope });
    const badge = <span className={`op-badge origin-${shown.origin}`} data-testid={`origin-${setting.key}`} title={t('Where the value comes from')}>{t(ORIGINS[shown.origin])}</span>;
    const choice = setting.choices?.find(entry => entry.value === shown.value);

    let heading: React.ReactNode;
    let control: React.ReactNode = null;
    switch (setting.control) {
        case 'boolean':
            heading = (
                <label>
                    <input id={id} type="checkbox" checked={shown.value === true} disabled={locked} onChange={event => set(event.target.checked)} />
                    {title}
                </label>
            );
            break;
        case 'enum':
            heading = <span>{title}</span>;
            control = (
                <>
                    <div className="op-select">
                        <Select id={id} aria-label={title} value={displayed(shown.value)} disabled={locked}
                            options={(setting.choices ?? []).map(entry => ({ value: entry.value, label: entry.value }))} onChange={set} />
                    </div>
                    {choice?.description && <span className="op-choice">{choice.description}</span>}
                </>
            );
            break;
        case 'number':
        case 'string':
            heading = <label htmlFor={id}>{title}</label>;
            control = <TextField setting={setting} value={shown.value} disabled={locked} onCommit={set} />;
            break;
        default:
            heading = <span>{title}</span>;
            control = <button type="button" className="link" onClick={() => post({ type: 'openSettingsJson', scope })}>{t('Edit in settings.json')}</button>;
    }

    return (
        <div className="op-setting">
            <div className="op-title">{heading}{badge}</div>
            <span className="op-key">{setting.key}</span>
            {setting.description && <Markdown className="op-description" text={setting.description} />}
            {control && <div className="op-control">{control}</div>}
            {locked && <div className="op-note">{t('Only in the user settings')}</div>}
            {shown.overriddenByWorkspace && <div className="op-note">{t('The workspace settings override this value.')}</div>}
            <div className="op-links">
                {shown.own && !locked && (
                    <button type="button" className="link" aria-label={t('Reset {0}', title)} onClick={() => post({ type: 'reset', key: setting.key, scope })}>{t('Reset')}</button>
                )}
                <button type="button" className="link" onClick={() => post({ type: 'openSettings', key: setting.key })}>{t('Open in VS Code Settings')}</button>
            </div>
        </div>
    );
};

const Tree: React.FC<{ nodes: readonly PageNode[]; selected: string; onSelect(id: string): void; level?: number }> = ({ nodes, selected, onSelect, level = 1 }) => (
    <>
        {nodes.map(node => (
            <li key={node.id} role="treeitem" aria-label={t(node.title)} aria-level={level} aria-selected={node.id === selected}
                aria-expanded={node.children.length ? true : undefined}
                onClick={event => {
                    event.stopPropagation();
                    onSelect(node.children.length ? leaves(node.children)[0].id : node.id);
                }}>
                <button type="button" className="op-row" tabIndex={node.id === selected ? 0 : -1} style={{ paddingLeft: 8 + (level - 1) * 14 }}>
                    {t(node.title)}
                </button>
                {node.children.length > 0 && (
                    <ul role="group">
                        <Tree nodes={node.children} selected={selected} onSelect={onSelect} level={level + 1} />
                    </ul>
                )}
            </li>
        ))}
    </>
);

/** Visual Studio's Tools > Options for this extension: its settings on pages, written to VS Code's user or workspace settings */
export const App: React.FC<{ api: OptionsApi }> = ({ api }) => {
    const [state, setState] = useState<OptionsState>();
    const [error, setError] = useState<string>();
    const [scope, setScope] = useState<OptionScope>('user');
    const [page, setPage] = useState<string>();

    useEffect(() => {
        const onMessage = (event: MessageEvent<OptionsMessage>) => {
            const message = event.data;
            switch (message.type) {
                case 'state':
                    setState(message.state);
                    setError(undefined);
                    if (!message.state.hasWorkspace) {
                        setScope('user');
                    }
                    break;
                case 'error':
                    setError(message.message);
                    break;
            }
        };
        window.addEventListener('message', onMessage);
        api.postMessage({ type: 'ready' });
        return () => window.removeEventListener('message', onMessage);
    }, [api]);

    const tree = useMemo(() => pageTree(state?.settings ?? []), [state]);
    const pages = useMemo(() => leaves(tree), [tree]);

    if (!state) {
        return <h1>{t('Options')}</h1>;
    }
    const current = pages.find(entry => entry.id === page) ?? pages[0];
    const post = (request: OptionsRequest) => api.postMessage(request);
    const settings = state.settings.filter(setting => setting.page.join('/') === current?.id);
    const onTreeKey = (event: React.KeyboardEvent) => {
        const at = pages.indexOf(current);
        const moves: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: pages.length - 1 };
        if (event.key in moves && pages.length) {
            event.preventDefault();
            const next = pages[(moves[event.key] + pages.length) % pages.length];
            setPage(next.id);
            requestAnimationFrame(() => (document.querySelector('.op-tree [aria-selected=true] > .op-row') as HTMLElement | null)?.focus());
        }
    };

    return (
        <>
            <style>{CSS}</style>
            <header className="op-header">
                <h1>{t('Options')}</h1>
                <div className="op-scope" role="radiogroup" aria-label={t('Settings to change')}>
                    <span>{t('Settings to change')}</span>
                    {(['user', 'workspace'] as const).map(entry => (
                        <label key={entry}>
                            <input type="radio" name="scope" checked={scope === entry} disabled={entry === 'workspace' && !state.hasWorkspace}
                                onChange={() => setScope(entry)} />
                            <span>{t(ORIGINS[entry])}</span>
                        </label>
                    ))}
                </div>
            </header>
            <p className="op-intro">{t('The settings of this extension, on Visual Studio\'s Options pages. They are VS Code settings: a change here is a change in settings.json, and a change there shows here.')}</p>
            {error && (
                <div className="error" role="alert">
                    {error} <button className="action" onClick={() => setError(undefined)}>{t('Dismiss')}</button>
                </div>
            )}
            <div className="op-layout">
                <ul className="op-tree" role="tree" aria-label={t('Options pages')} onKeyDown={onTreeKey}>
                    <Tree nodes={tree} selected={current?.id ?? ''} onSelect={setPage} />
                </ul>
                {current && (
                    <section className="op-page" aria-labelledby="op-page-title">
                        <h2 id="op-page-title">{current.id.split('/').map(part => t(part)).join(' > ')}</h2>
                        {settings.map(setting => <Setting key={setting.key} setting={setting} scope={scope} post={post} />)}
                    </section>
                )}
            </div>
        </>
    );
};
