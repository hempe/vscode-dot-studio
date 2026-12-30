import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExceptionRowContext, ExceptionSettingsMessage, ExceptionSettingsRequest, ExceptionSettingsState } from '../../types/exceptionSettings';
import { breaksOn, effectiveSet, isValidTypeName, rootState } from '../../types/exceptionFilters';
import { t } from '../shared/i18n';
import { useHostMessages } from '../shared/useHostMessages';
import { moveIndex, pageSize, TypeAhead } from '../shared/rovingFocus';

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
const TriState: React.FC<{ state: 'checked' | 'mixed' | 'unchecked'; label: string; onChange(value: boolean): void; onClick(): void }> = ({ state, label, onChange, onClick }) => (
    <input type="checkbox" aria-label={label} checked={state === 'checked'} aria-checked={state === 'mixed' ? 'mixed' : state === 'checked'}
        ref={element => { if (element) { element.indeterminate = state === 'mixed'; } }} tabIndex={-1} onMouseDown={keepRowFocus} onClick={event => { event.stopPropagation(); onClick(); }}
        onChange={() => onChange(state !== 'checked')} />
);

/** The category row's key in the tree (no type name has a '*') */
const ROOT = '*';

/** A click on a control in a row leaves the keyboard focus on the row (the tree is one Tab stop; its controls are not) */
const keepRowFocus = (event: React.MouseEvent) => event.preventDefault();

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
    /** The tree's current row (ROOT: the category): its one Tab stop, where the arrow keys start (#202) */
    const [active, setActive] = useState<string>();
    const typeAhead = useRef(new TypeAhead());

    useHostMessages<ExceptionSettingsMessage>({
        state: message => {
            setState(message.state);
            setError(undefined);
        },
        error: message => setError(message.message),
    });
    useEffect(() => {
        api.postMessage({ type: 'ready' });
    }, [api]);

    // Stopped on an exception: its row is selected and shown, as when Visual Studio opens the window from the exception helper
    const stoppedOn = state?.stoppedOn;
    useEffect(() => {
        if (stoppedOn) {
            setSelected([stoppedOn]);
            setAnchor(stoppedOn);
            setActive(stoppedOn);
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

    // The tree's rows: the category, then its types while it is expanded
    const order = [ROOT, ...(expanded ? visible : [])];
    const current = active !== undefined && order.includes(active) ? active : (order.find(key => selected.includes(key)) ?? ROOT);
    const focusRow = (key: string) => {
        setActive(key);
        rows.current.get(key)?.focus();
    };
    /** The focus to a row by a key: it selects the row as a click (Shift extends the selection, Ctrl moves only the focus) */
    const moveTo = (key: string, event: React.KeyboardEvent) => {
        if (!event.ctrlKey && !event.metaKey) {
            if (key === ROOT) {
                if (!event.shiftKey) {
                    setSelected([]);
                }
            } else {
                select(key, event);
            }
        }
        focusRow(key);
        rows.current.get(key)?.scrollIntoView?.({ block: 'nearest' });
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
            setActive(addName);
            setReveal(addName);
        }
    };

    const rootThrown = rootState(effectiveSet(settings, editor, 'thrown'));
    const setAll = (value: boolean) => api.postMessage({ type: 'setAll', column: 'thrown', value });

    /**
     * The tree's keys, as Visual Studio's: Up/Down, Home/End, Page Up/Page Down move (and select); Right expands the category or goes to its
     * first type, Left goes from a type to the category or collapses it; Space ticks Break When Thrown; Delete removes added types; typing
     * the start of a name goes to it
     */
    const onKeyDown = (event: React.KeyboardEvent) => {
        const row = (event.target as HTMLElement).closest('tr');
        const key = row?.dataset.key;
        if (key === undefined || event.altKey) {
            return;
        }
        const index = order.indexOf(key);
        const moved = moveIndex(event.key, index, order.length, pageSize(null, row));
        if (moved !== undefined) {
            event.preventDefault();
            moveTo(order[moved], event);
        } else if (event.key === 'ArrowRight' && key === ROOT) {
            event.preventDefault();
            if (!expanded) {
                setExpanded(true);
            } else if (visible.length) {
                moveTo(visible[0], event);
            }
        } else if (event.key === 'ArrowLeft') {
            event.preventDefault();
            if (key !== ROOT) {
                moveTo(ROOT, event);
            } else if (expanded) {
                setExpanded(false);
            }
        } else if (event.key === ' ' && !typeAhead.current.typing) {
            event.preventDefault();
            if (key === ROOT) {
                setAll(rootThrown !== 'checked');
            } else {
                toggle(key, !breaksOn(settings, editor, 'thrown', key));
            }
        } else if (event.key === 'Delete') {
            event.preventDefault();
            remove();
        } else {
            const found = typeAhead.current.find(event, order.map(entry => entry === ROOT ? t('Common Language Runtime Exceptions') : entry), index);
            if (found !== undefined) {
                event.preventDefault();
                moveTo(order[found], event);
            }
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

            {/* A tree of rows with columns (a tree grid, as Visual Studio's): one Tab stop, the arrow keys inside (#202) */}
            <table className="grid exceptions" role="treegrid" aria-multiselectable="true" aria-label={t('Exception Settings')}>
                <thead>
                    <tr>
                        <th style={{ width: 1, whiteSpace: 'nowrap' }}>{t('Break When Thrown')}</th>
                        <th>{t('Exception')}</th>
                        {/* not squeezed to its narrowest (width 1): its text then took three lines in a wide tab; it still wraps in a narrow one */}
                        <th style={{ whiteSpace: 'nowrap' }}>{t('Additional Actions')}</th>
                    </tr>
                </thead>
                <tbody onKeyDown={onKeyDown}>
                    <tr className="root" data-key={ROOT} ref={element => { if (element) { rows.current.set(ROOT, element); } else { rows.current.delete(ROOT); } }}
                        tabIndex={current === ROOT ? 0 : -1} aria-level={1} aria-expanded={expanded}
                        onClick={() => { setSelected([]); setActive(ROOT); }} data-vscode-context={rowContext({ webviewSection: 'exceptionCategory', exceptionContinuesUnhandled: userUnhandledRoot === 'unchecked' })}>
                        <td style={{ textAlign: 'center' }}>
                            <TriState state={rootThrown} label={`${t('Common Language Runtime Exceptions')}: ${t('Break When Thrown')}`}
                                onClick={() => focusRow(ROOT)} onChange={setAll} />
                        </td>
                        <td>
                            <button className="twisty" tabIndex={-1} aria-expanded={expanded} onMouseDown={keepRowFocus}
                                onClick={event => { event.stopPropagation(); setExpanded(!expanded); focusRow(ROOT); }}>{expanded ? '▾' : '▸'}</button>
                            {' '}<strong>{t('Common Language Runtime Exceptions')}</strong>
                        </td>
                        <td className="actions">{userUnhandledRoot === 'unchecked' ? t('Continue when unhandled in user code') : ''}</td>
                    </tr>
                    {expanded && visible.map(name => {
                        const isSelected = selected.includes(name);
                        return (
                            <tr key={name} ref={element => { if (element) { rows.current.set(name, element); } else { rows.current.delete(name); } }}
                                data-key={name} tabIndex={name === current ? 0 : -1} aria-level={2} aria-selected={isSelected} className={`${isSelected ? 'selected' : ''}${name === state.stoppedOn ? ' stopped' : ''}`}
                                data-vscode-context={rowContext({ webviewSection: 'exceptionType', exceptionType: name, exceptionContinuesUnhandled: continues(name), exceptionAdded: custom.has(name) })}
                                onClick={event => { select(name, event); setActive(name); }} onContextMenu={() => onContextMenu(name)}>
                                <td style={{ textAlign: 'center' }}>
                                    <input type="checkbox" aria-label={`${name}: ${t('Break When Thrown')}`} checked={breaksOn(settings, editor, 'thrown', name)}
                                        tabIndex={-1} onMouseDown={keepRowFocus} onClick={event => { event.stopPropagation(); focusRow(name); }}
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
                        <tr aria-level={2}><td colSpan={3} className="empty">{t('No exception matches.')}</td></tr>
                    )}
                </tbody>
            </table>
        </>
    );
};
