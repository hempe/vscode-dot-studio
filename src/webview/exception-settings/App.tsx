import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExceptionRowContext, ExceptionSettingsMessage, ExceptionSettingsRequest, ExceptionSettingsState } from '../../types/exceptionSettings';
import { breaksOn, effectiveSet, isValidTypeName, rootState } from '../../types/exceptionFilters';
import { t } from '../shared/i18n';

export interface ExceptionSettingsApi {
    postMessage(message: ExceptionSettingsRequest): void;
}

/** The table's own look, on top of the form styles of the tab's page */
const STYLE = `
table.exceptions tr.selected td { background: var(--vscode-list-inactiveSelectionBackground); color: var(--vscode-list-inactiveSelectionForeground); }
table.exceptions tr.selected:focus td { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
table.exceptions tr:focus { outline: 1px solid var(--vscode-list-focusOutline, var(--vscode-focusBorder)); outline-offset: -1px; }
table.exceptions tr.stopped td:last-child { font-weight: 600; }
table.exceptions td { padding: 2px 8px; }
table.exceptions .meta { color: var(--vscode-descriptionForeground); font-size: 0.9em; }
table.exceptions td.actions { color: var(--vscode-descriptionForeground); }
table.exceptions tr.selected .meta { color: inherit; }
table.exceptions button.twisty { border: none; background: none; color: inherit; font: inherit; cursor: pointer; width: 16px; padding: 0; }
/* like VS Code's input validation message: Light Modern's errorForeground on the page is below 4.5:1 */
.add-row .problem { color: var(--vscode-inputValidation-errorForeground, var(--vscode-foreground)); background: var(--vscode-inputValidation-errorBackground); border: 1px solid var(--vscode-inputValidation-errorBorder); padding: 2px 6px; align-self: center; }
/* the page's notes are dimmed with opacity, which takes the link in them below 4.5:1 in Light Modern */
p.note { opacity: 1; color: var(--vscode-descriptionForeground); }
`;

/** A type name that may break after its dots, so a narrow tab does not scroll sideways (the text stays the same) */
const TypeName: React.FC<{ name: string }> = ({ name }) => (
    <>{name.split('.').map((part, index, parts) => (
        <React.Fragment key={index}>{part}{index < parts.length - 1 && <>.<wbr /></>}</React.Fragment>
    ))}</>
);

/** A checkbox that can show "some" (the root row when only some types break) */
const TriState: React.FC<{ state: 'checked' | 'mixed' | 'unchecked'; label: string; onChange(value: boolean): void }> = ({ state, label, onChange }) => (
    <input type="checkbox" aria-label={label} checked={state === 'checked'} aria-checked={state === 'mixed' ? 'mixed' : state === 'checked'}
        ref={element => { if (element) { element.indeterminate = state === 'mixed'; } }}
        onChange={() => onChange(state !== 'checked')} />
);

/** A row's context for the tab's context menu (Continue When Unhandled in User Code, Delete) */
const rowContext = (context: Omit<ExceptionRowContext, 'preventDefaultContextMenuItems'>) =>
    JSON.stringify({ ...context, preventDefaultContextMenuItems: true } satisfies ExceptionRowContext);

/**
 * Visual Studio's Exception Settings window: the Common Language Runtime exceptions to break on when thrown. As in Visual Studio
 * (2017 and later), whether a type breaks when user-unhandled is Continue When Unhandled in User Code in a row's context menu,
 * shown in the Additional Actions column.
 */
export const App: React.FC<{ api: ExceptionSettingsApi }> = ({ api }) => {
    const [state, setState] = useState<ExceptionSettingsState>();
    const [error, setError] = useState<string>();
    const [search, setSearch] = useState('');
    const [onlyChecked, setOnlyChecked] = useState(false);
    const [expanded, setExpanded] = useState(true);
    const [selected, setSelected] = useState<string[]>([]);
    const [anchor, setAnchor] = useState<string>();
    const [adding, setAdding] = useState<string>();
    /** A row to scroll to once it is shown (the stopped type, an added type once the host's list has it) */
    const [reveal, setReveal] = useState<string>();
    const rows = useRef(new Map<string, HTMLTableRowElement>());

    useEffect(() => {
        const onMessage = (event: MessageEvent<ExceptionSettingsMessage>) => {
            const message = event.data;
            switch (message.type) {
                case 'state':
                    setState(message.state);
                    setError(undefined);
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

    // Stopped on an exception: its row is selected and shown, as when Visual Studio opens the window from the exception helper
    const stoppedOn = state?.stoppedOn;
    useEffect(() => {
        if (stoppedOn) {
            setSelected([stoppedOn]);
            setAnchor(stoppedOn);
            setExpanded(true);
            setSearch('');
            setReveal(stoppedOn);
        }
    }, [stoppedOn]);

    // The extension's context menu commands act on the selected rows
    useEffect(() => {
        api.postMessage({ type: 'select', names: selected });
    }, [api, selected]);

    const visible = useMemo(() => {
        if (!state) {
            return [];
        }
        const text = search.trim().toLowerCase();
        return state.catalog.filter(name => (!text || name.toLowerCase().includes(text))
            && (!onlyChecked || breaksOn(state.settings, state.editor, 'thrown', name)));
    }, [state, search, onlyChecked]);

    // After the render that shows the row
    useEffect(() => {
        const element = reveal ? rows.current.get(reveal) : undefined;
        if (element) {
            element.scrollIntoView({ block: 'center' });
            setReveal(undefined);
        }
    }, [reveal, visible, expanded]);

    if (!state) {
        return <h1>{t('Exception Settings')}</h1>;
    }

    const { settings, editor } = state;
    const custom = new Set(settings.custom);
    const removable = selected.filter(name => custom.has(name));
    const continues = (name: string) => !breaksOn(settings, editor, 'userUnhandled', name);
    const userUnhandledRoot = rootState(effectiveSet(settings, editor, 'userUnhandled'));

    const select = (name: string, event: React.MouseEvent | React.KeyboardEvent) => {
        if (event.shiftKey && anchor) {
            const from = visible.indexOf(anchor);
            const to = visible.indexOf(name);
            if (from >= 0 && to >= 0) {
                setSelected(visible.slice(Math.min(from, to), Math.max(from, to) + 1));
                return;
            }
        }
        if (event.ctrlKey || event.metaKey) {
            setSelected(selected.includes(name) ? selected.filter(entry => entry !== name) : [...selected, name]);
        } else {
            setSelected([name]);
        }
        setAnchor(name);
    };

    const toggle = (name: string, value: boolean) => {
        // A checkbox of a selected row sets every selected row
        const names = selected.includes(name) ? selected : [name];
        api.postMessage({ type: 'setChoice', column: 'thrown', names, value });
    };

    // As in Visual Studio, a right-click on a row that is not selected selects it (the menu acts on the selection)
    const onContextMenu = (name: string) => {
        if (!selected.includes(name)) {
            setSelected([name]);
            setAnchor(name);
        }
    };

    const remove = () => {
        if (removable.length) {
            api.postMessage({ type: 'remove', names: removable });
            setSelected(selected.filter(name => !custom.has(name)));
        }
    };

    const addName = adding?.trim() ?? '';
    const addProblem = adding === undefined || !addName ? undefined
        : !isValidTypeName(addName) ? t('Enter the full type name, such as System.InvalidOperationException.')
            : undefined;
    const add = () => {
        if (addName && !addProblem) {
            api.postMessage({ type: 'add', name: addName });
            setAdding(undefined);
            setSearch('');
            setSelected([addName]);
            setAnchor(addName);
            setReveal(addName);
        }
    };

    const onKeyDown = (event: React.KeyboardEvent, name: string) => {
        const index = visible.indexOf(name);
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const next = visible[index + (event.key === 'ArrowDown' ? 1 : -1)];
            if (next) {
                select(next, event);
                rows.current.get(next)?.focus();
            }
        } else if (event.key === ' ') {
            event.preventDefault();
            toggle(name, !breaksOn(settings, editor, 'thrown', name));
        } else if (event.key === 'Delete') {
            event.preventDefault();
            remove();
        }
    };

    const debuggerNote = state.debugger === 'netcoredbg'
        ? t('Open VSX C# extension (netcoredbg): exceptions thrown inside libraries and .NET stop too, whatever justMyCode says.')
        : state.debugger === 'vsdbg'
            ? t('Microsoft\'s debugger: exceptions thrown inside libraries and .NET stop only with "justMyCode": false in the launch configuration.')
            : undefined;

    return (
        <>
            <style>{STYLE}</style>
            <h1>{t('Exception Settings')}</h1>
            <p className="note">
                {t('Checked types stop the .NET debugger when they are thrown. The debugger also stops when your code does not handle an exception, unless the type shows Continue when unhandled in user code (right-click a type to change it). Types you leave as they are follow the All Exceptions and User-Unhandled Exceptions filters of the Breakpoints section.')}
                {' '}{t('Changes apply to the next debug session and to the running ones. An unhandled exception always stops.')}
                {' '}<a className="link" role="button" tabIndex={0} onClick={() => api.postMessage({ type: 'openBreakpoints' })}
                    onKeyDown={event => { if (event.key === 'Enter') { api.postMessage({ type: 'openBreakpoints' }); } }}>{t('Show the Breakpoints section')}</a>
            </p>
            {debuggerNote && <p className="note">{debuggerNote}</p>}
            {!state.editorSeen && <p className="note">{t('Until the first debug session, the filters are shown as the debugger sets them by default.')}</p>}
            {error && (
                <div className="error" role="alert">
                    {error} <button className="action" onClick={() => setError(undefined)}>{t('Dismiss')}</button>
                </div>
            )}
            {state.stoppedOn && <div className="status" role="status">{t('Stopped on {0}.', state.stoppedOn)}</div>}

            <div className="toolbar">
                <input type="text" aria-label={t('Search')} placeholder={t('Search')} value={search} onChange={event => setSearch(event.target.value)} />
                <label className="check" style={{ margin: 0, alignItems: 'center' }}>
                    <input type="checkbox" checked={onlyChecked} onChange={event => setOnlyChecked(event.target.checked)} />
                    {t('Show only checked')}
                </label>
                <button className="action" onClick={() => setAdding('')}>{t('Add')}</button>
                <button className="action" disabled={!removable.length} onClick={remove}
                    title={t('Removes the types you added')}>{t('Remove')}</button>
                <button className="action" onClick={() => api.postMessage({ type: 'restoreDefaults' })}>{t('Restore to Default')}</button>
            </div>
            {adding !== undefined && (
                <div className="toolbar add-row">
                    <input type="text" autoFocus aria-label={t('Exception type to add')} placeholder="MyApp.OrderNotFoundException" value={adding}
                        onChange={event => setAdding(event.target.value)}
                        onKeyDown={event => { if (event.key === 'Enter') { add(); } else if (event.key === 'Escape') { setAdding(undefined); } }} />
                    <button className="action" onClick={() => setAdding(undefined)}>{t('Cancel')}</button>
                    <button className="action primary" disabled={!addName || !!addProblem} onClick={add}>{t('Add')}</button>
                    {addProblem && <span className="problem" role="status">{addProblem}</span>}
                </div>
            )}

            <table className="grid exceptions" aria-label={t('Exception Settings')}>
                <thead>
                    <tr>
                        <th style={{ width: 1, whiteSpace: 'nowrap' }}>{t('Break When Thrown')}</th>
                        <th>{t('Exception')}</th>
                        {/* not squeezed to its narrowest (width 1): its text then took three lines in a wide tab; it still wraps in a narrow one */}
                        <th style={{ whiteSpace: 'nowrap' }}>{t('Additional Actions')}</th>
                    </tr>
                </thead>
                <tbody>
                    <tr className="root" data-vscode-context={rowContext({ webviewSection: 'exceptionCategory', exceptionContinuesUnhandled: userUnhandledRoot === 'unchecked' })}>
                        <td style={{ textAlign: 'center' }}>
                            <TriState state={rootState(effectiveSet(settings, editor, 'thrown'))}
                                label={`${t('Common Language Runtime Exceptions')}: ${t('Break When Thrown')}`}
                                onChange={value => api.postMessage({ type: 'setAll', column: 'thrown', value })} />
                        </td>
                        <td>
                            <button className="twisty" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '▾' : '▸'}</button>
                            {' '}<strong>{t('Common Language Runtime Exceptions')}</strong>
                        </td>
                        <td className="actions">{userUnhandledRoot === 'unchecked' ? t('Continue when unhandled in user code') : ''}</td>
                    </tr>
                    {expanded && visible.map(name => {
                        const isSelected = selected.includes(name);
                        return (
                            <tr key={name} ref={element => { if (element) { rows.current.set(name, element); } else { rows.current.delete(name); } }}
                                tabIndex={0} aria-selected={isSelected} className={`${isSelected ? 'selected' : ''}${name === state.stoppedOn ? ' stopped' : ''}`}
                                data-vscode-context={rowContext({ webviewSection: 'exceptionType', exceptionType: name, exceptionContinuesUnhandled: continues(name), exceptionAdded: custom.has(name) })}
                                onClick={event => select(name, event)} onKeyDown={event => onKeyDown(event, name)} onContextMenu={() => onContextMenu(name)}>
                                <td style={{ textAlign: 'center' }}>
                                    <input type="checkbox" aria-label={`${name}: ${t('Break When Thrown')}`} checked={breaksOn(settings, editor, 'thrown', name)}
                                        onClick={event => event.stopPropagation()}
                                        onChange={event => toggle(name, event.target.checked)} />
                                </td>
                                <td style={{ paddingLeft: 28 }}>
                                    <TypeName name={name} />
                                    {custom.has(name) && <span className="meta">{' '}{t('(added)')}</span>}
                                </td>
                                <td className="actions">{continues(name) ? t('Continue when unhandled in user code') : ''}</td>
                            </tr>
                        );
                    })}
                    {expanded && visible.length === 0 && (
                        <tr><td colSpan={3} className="empty">{t('No exception matches.')}</td></tr>
                    )}
                </tbody>
            </table>
        </>
    );
};
