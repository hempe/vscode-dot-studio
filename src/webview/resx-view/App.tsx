import React, { useEffect, useRef, useState } from 'react';
import type { ResxRow } from '../../services/resx/resxDocument';
import type { ResxMessage, ResxRequest, ResxState } from '../../types/resx';
import { t } from '../shared/i18n';

export interface ResxApi {
    postMessage(message: ResxRequest): void;
}

const DOCS = 'https://github.com/hempe/vscode-dot-studio/blob/master/docs/resx-editor.md';

// Visual Studio's Resource Explorer: a grid of name, neutral value, a column per culture and comment, in VS Code's colours
const CSS = `
#root { max-width: none; }
.rx-header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px; margin: 16px 0 4px; }
.rx-header h1 { margin: 0; }
.rx-sub { color: var(--vscode-descriptionForeground); }
.rx-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin: 8px 0; }
.rx-toolbar input[type=text] { width: 280px; flex: none; }
.rx-toolbar label { display: inline-flex; align-items: center; gap: 4px; }
.rx-note { color: var(--vscode-descriptionForeground); margin: 4px 0; line-height: 1.4; }
.rx-note code { font-family: var(--vscode-editor-font-family); }
.rx-unsaved { color: var(--vscode-editorWarning-foreground, var(--vscode-descriptionForeground)); margin: 4px 0; }
.rx-wrap { overflow-x: auto; }
table.rx { border-collapse: collapse; width: 100%; table-layout: fixed; margin: 8px 0; }
table.rx th { text-align: left; font-weight: 600; padding: 4px 6px; border-bottom: 1px solid var(--vscode-panel-border); vertical-align: bottom; }
table.rx th .rx-culture { display: block; font-weight: normal; color: var(--vscode-descriptionForeground); font-size: 0.9em; }
table.rx td { padding: 1px 2px; border-bottom: 1px solid var(--vscode-widget-border, transparent); vertical-align: top; }
table.rx col.rx-col-name { width: 18%; }
table.rx col.rx-col-remove { width: 64px; }
table.rx tr:hover td { background: var(--vscode-list-hoverBackground); }
/* table.rx: wins over the page's input[type=text] (a name cell was a framed input box, the value cells were not) */
table.rx .rx-cell { display: block; width: 100%; box-sizing: border-box; resize: none; overflow: hidden; margin: 0; padding: 3px 4px;
    font: inherit; color: inherit; background: transparent; border: 1px solid transparent; border-radius: 2px; }
/* a long text wraps and the cell grows with it (it was cut off after the first line) */
table.rx textarea.rx-cell { field-sizing: content; }
table.rx .rx-cell:hover { border-color: var(--vscode-input-border, var(--vscode-panel-border)); }
table.rx .rx-cell:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); }
table.rx .rx-cell.rx-missing { background: var(--vscode-inputValidation-warningBackground, transparent); border-left: 2px solid var(--vscode-editorWarning-foreground, var(--vscode-inputValidation-warningBorder)); }
table.rx .rx-cell.rx-missing::placeholder { color: var(--vscode-editorWarning-foreground, var(--vscode-descriptionForeground)); font-style: italic; }
.rx-readonly { padding: 4px; color: var(--vscode-descriptionForeground); font-style: italic; overflow-wrap: anywhere; }
.rx-name-only { padding: 4px; color: var(--vscode-descriptionForeground); }
.rx-remove { background: none; border: none; color: var(--vscode-descriptionForeground); font: inherit; cursor: pointer; padding: 4px; }
.rx-remove:hover, .rx-remove:focus-visible { color: var(--vscode-foreground); outline: 1px solid var(--vscode-focusBorder); }
tfoot td { padding-top: 8px; border-bottom: none; }
table.rx tfoot .rx-cell { border-color: var(--vscode-input-border, var(--vscode-panel-border)); background: var(--vscode-input-background); color: var(--vscode-input-foreground); }
.rx-count { color: var(--vscode-descriptionForeground); }
`;

/** The culture's name in the language of the page (VS Code's): "German (Switzerland)" */
function cultureLabel(culture: string): string {
    try {
        const language = document.documentElement.lang || 'en';
        const name = new Intl.DisplayNames([language], { type: 'language' }).of(culture);
        return name && name !== culture ? name : '';
    } catch {
        return '';
    }
}

const lines = (text: string) => Math.max(1, text.split('\n').length);

/** A cell: written on Enter (Shift+Enter: a new line in multi-line cells) or when it loses the focus, if it changed; Escape goes back */
const Cell: React.FC<{
    value: string; label: string; testId: string; multiline?: boolean; placeholder?: string; className?: string; title?: string;
    onCommit(value: string): void;
}> = ({ value, label, testId, multiline = true, placeholder, className, title, onCommit }) => {
    const [draft, setDraft] = useState(value);
    const reverted = useRef(false);
    useEffect(() => setDraft(value), [value]);
    const commit = () => {
        if (reverted.current) {
            reverted.current = false;
            return;
        }
        if (draft !== value) {
            onCommit(draft);
        }
    };
    const keyDown = (event: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
        if (event.key === 'Enter' && !(multiline && event.shiftKey)) {
            event.preventDefault();
            event.currentTarget.blur();
        } else if (event.key === 'Escape') {
            reverted.current = true;
            setDraft(value);
            event.currentTarget.blur();
        }
    };
    const props = {
        className: `rx-cell${className ? ` ${className}` : ''}`, value: draft, 'aria-label': label, 'data-testid': testId, placeholder, title,
        onBlur: commit, onKeyDown: keyDown,
    };
    return multiline
        ? <textarea {...props} rows={lines(draft)} onChange={event => setDraft(event.target.value)} />
        : <input type="text" {...props} onChange={event => setDraft(event.target.value)} />;
};

const Row: React.FC<{ row: ResxRow; cultures: string[]; post(request: ResxRequest): void }> = ({ row, cultures, post }) => {
    const valueCell = (culture: string) => {
        const value = culture ? row.cultures[culture] : row.value;
        const column = culture || t('Neutral value');
        if (row.readOnly) {
            return <div className="rx-readonly" title={t('Not a string: change it in the XML.')}>{value === undefined ? '' : row.kind ?? ''}</div>;
        }
        const missing = culture !== '' && value === undefined && row.inNeutral;
        return (
            <Cell value={value ?? ''} label={t('{0}: {1}', row.name, column)} testId={`value-${row.name}-${culture || 'neutral'}`}
                className={missing ? 'rx-missing' : undefined}
                placeholder={missing ? t('No value') : !culture && !row.inNeutral ? t('Not in the neutral file') : undefined}
                title={missing ? t('No value for {0}: the neutral value is used.', culture) : undefined}
                onCommit={text => post({ type: 'setValue', name: row.name, culture, value: text })} />
        );
    };
    return (
        <tr data-testid={`row-${row.name}`}>
            <td>
                {row.readOnly
                    ? <div className="rx-name-only">{row.name}</div>
                    : <Cell value={row.name} multiline={false} label={t('Name of {0}', row.name)} testId={`name-${row.name}`}
                        onCommit={newName => post({ type: 'rename', name: row.name, newName })} />}
            </td>
            <td>{valueCell('')}</td>
            {cultures.map(culture => <td key={culture}>{valueCell(culture)}</td>)}
            <td>
                {row.readOnly || !row.inNeutral
                    ? <div className="rx-readonly">{row.comment ?? ''}</div>
                    : <Cell value={row.comment ?? ''} label={t('Comment of {0}', row.name)} testId={`comment-${row.name}`}
                        onCommit={comment => post({ type: 'setComment', name: row.name, comment })} />}
            </td>
            <td>
                <button className="rx-remove" aria-label={t('Remove {0}', row.name)} title={t('Remove {0}', row.name)}
                    onClick={() => post({ type: 'remove', name: row.name })}>{'\u2715'}</button>
            </td>
        </tr>
    );
};

/** The new row at the end, as in Visual Studio: a name, its neutral value and comment */
const AddRow: React.FC<{ span: number; rows: readonly ResxRow[]; post(request: ResxRequest): void }> = ({ span, rows, post }) => {
    const [name, setName] = useState('');
    const [value, setValue] = useState('');
    const [comment, setComment] = useState('');
    // The name just added: the fields clear once the table has it; a refused add (empty, duplicate) keeps the typed text
    const [pending, setPending] = useState<string>();
    useEffect(() => {
        if (pending !== undefined && rows.some(row => row.name === pending)) {
            setPending(undefined);
            setName('');
            setValue('');
            setComment('');
        }
    }, [rows, pending]);
    const add = () => {
        const trimmed = name.trim();
        // A name the table already has (ignoring case) is refused: nothing to wait for
        setPending(trimmed && !rows.some(row => row.name.toLowerCase() === trimmed.toLowerCase()) ? trimmed : undefined);
        post({ type: 'add', name, value, comment });
    };
    const enter = (event: React.KeyboardEvent) => {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            add();
        }
    };
    return (
        <tr>
            <td><input type="text" className="rx-cell" aria-label={t('New name')} placeholder={t('New name')} value={name} onChange={event => setName(event.target.value)} onKeyDown={enter} /></td>
            <td><input type="text" className="rx-cell" aria-label={t('New value')} placeholder={t('Value')} value={value} onChange={event => setValue(event.target.value)} onKeyDown={enter} /></td>
            {span > 0 && <td colSpan={span} />}
            <td><input type="text" className="rx-cell" aria-label={t('New comment')} placeholder={t('Comment')} value={comment} onChange={event => setComment(event.target.value)} onKeyDown={enter} /></td>
            <td><button className="action primary" onClick={add}>{t('Add')}</button></td>
        </tr>
    );
};

export const App: React.FC<{ api: ResxApi }> = ({ api }) => {
    const [state, setState] = useState<ResxState>();
    const [refused, setRefused] = useState<string>();
    // A refused change: the cells go back to what the files have
    const [revision, setRevision] = useState(0);
    const [filter, setFilter] = useState('');
    const [missingOnly, setMissingOnly] = useState(false);

    useEffect(() => {
        const listener = (event: MessageEvent<ResxMessage>) => {
            const message = event.data;
            if (message.type === 'state') {
                setState(message.state);
            } else if (message.type === 'refused') {
                setRefused(message.message);
                setRevision(value => value + 1);
            }
        };
        window.addEventListener('message', listener);
        api.postMessage({ type: 'ready' });
        return () => window.removeEventListener('message', listener);
    }, [api]);

    const post = (request: ResxRequest) => {
        setRefused(undefined);
        api.postMessage(request);
    };

    const cultures = state?.cultures ?? [];
    const isMissing = (row: ResxRow) => !row.readOnly && row.inNeutral && cultures.some(culture => row.cultures[culture] === undefined);
    const needle = filter.trim().toLowerCase();
    const rows = (state?.rows ?? []).filter(row => (!missingOnly || isMissing(row))
        && (!needle || [row.name, row.value, row.comment, ...Object.values(row.cultures)].some(text => text?.toLowerCase().includes(needle))));

    if (!state) {
        return <style>{CSS}</style>;
    }
    const missing = state.rows.filter(isMissing).length;
    return (
        <>
            <style>{CSS}</style>
            <div className="rx-header">
                <h1>{state.neutral}</h1>
                <span className="rx-sub">
                    {cultures.length ? t('Neutral language and {0}', cultures.join(', ')) : t('No culture files (such as {0})', state.neutral.replace(/\.resx$/i, '.de.resx'))}
                </span>
            </div>
            <div className="rx-toolbar">
                <input type="text" aria-label={t('Filter')} placeholder={t('Filter by name, value or comment')} value={filter} onChange={event => setFilter(event.target.value)} />
                {cultures.length > 0 && (
                    <label>
                        <input type="checkbox" checked={missingOnly} onChange={event => setMissingOnly(event.target.checked)} />
                        {t('Missing translations only')}
                    </label>
                )}
                <span className="rx-count">
                    {t(state.rows.length === 1 ? '{0} resource' : '{0} resources', state.rows.length)}
                    {missing > 0 && ` · ${t(missing === 1 ? '{0} resource with missing translations' : '{0} resources with missing translations', missing)}`}
                </span>
                <button className="action" onClick={() => post({ type: 'addCulture' })}>{t('Add Language...')}</button>
                <button className="action" onClick={() => post({ type: 'openXml' })}>{t('Open XML')}</button>
            </div>
            <p className="rx-note">
                {t('{0} is not written by this editor: the build generates the strongly typed class, or Visual Studio\'s ResXFileCodeGenerator when the file is saved there.', state.designer ?? state.neutral.replace(/\.resx$/i, '.Designer.cs'))}{' '}
                <a href={DOCS}>{t('How to let dotnet build generate it')}</a>
            </p>
            {state.unsaved.length > 0 && <p className="rx-unsaved">{t('Also changed, saved with {0}: {1}', state.opened, state.unsaved.join(', '))}</p>}
            {refused && <div className="error" role="alert">{refused}</div>}
            {state.error && <div className="error" role="alert">{state.error}</div>}
            <div className="rx-wrap">
                <table className="rx">
                    <colgroup>
                        <col className="rx-col-name" />
                        <col />
                        {cultures.map(culture => <col key={culture} />)}
                        <col />
                        <col className="rx-col-remove" />
                    </colgroup>
                    <thead>
                        <tr>
                            <th>{t('Name')}</th>
                            <th>{t('Neutral value')}</th>
                            {cultures.map(culture => (
                                <th key={culture} data-testid={`culture-${culture}`}>
                                    {culture}
                                    <span className="rx-culture">{cultureLabel(culture)}</span>
                                </th>
                            ))}
                            <th>{t('Comment')}</th>
                            <th />
                        </tr>
                    </thead>
                    <tbody key={revision}>
                        {rows.map(row => <Row key={row.name} row={row} cultures={cultures} post={post} />)}
                    </tbody>
                    {!state.error && <tfoot><AddRow span={cultures.length} rows={state.rows} post={post} /></tfoot>}
                </table>
            </div>
        </>
    );
};
