import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ERROR_LIST_ROW_SECTION, ErrorListFilter, ErrorListMessage, ErrorListRequest, ErrorListRow, ErrorListRowContext, ErrorListSummary } from '../../types/errorList';
import { t } from '../shared/i18n';
import { useHostMessages } from '../shared/useHostMessages';
import { useRovingTabIndex } from '../shared/rovingFocus';
import { messageParts, rowsAsText } from './errorListText';

export interface ErrorListApi {
    postMessage(message: ErrorListRequest): void;
}

type Column = 'severity' | 'code' | 'message' | 'project' | 'file' | 'line';
/** Columns with a value filter, like Visual Studio's column header filters */
type FilterColumn = 'code' | 'project' | 'file';

const SEVERITY_RANK: Record<ErrorListRow['severity'], number> = { error: 0, warning: 1, info: 2 };
const SHOWN: Record<ErrorListRow['severity'], keyof ErrorListFilter> = { error: 'errors', warning: 'warnings', info: 'infos' };

const cell = (row: ErrorListRow, column: Column): string | number =>
    column === 'severity' ? SEVERITY_RANK[row.severity] : column === 'line' ? row.line : (row[column] ?? '');

function compare(a: ErrorListRow, b: ErrorListRow, column: Column): number {
    const x = cell(a, column);
    const y = cell(b, column);
    const primary = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
    return primary || a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column;
}

/** The rows the toggles, the search and the column filters let through, sorted */
export function visibleRows(
    rows: ErrorListRow[], filter: ErrorListFilter, search: string, excluded: Partial<Record<FilterColumn, Set<string>>>,
    sort?: { column: Column; descending: boolean }
): ErrorListRow[] {
    const term = search.trim().toLowerCase();
    const result = rows.filter(row =>
        filter[SHOWN[row.severity]]
        && (!term || [row.code ?? '', row.message, row.project, row.file, String(row.line)].some(text => text.toLowerCase().includes(term)))
        && (Object.keys(excluded) as FilterColumn[]).every(column => !excluded[column]?.has(row[column] ?? '')));
    if (sort) {
        result.sort((a, b) => sort.descending ? compare(b, a, sort.column) : compare(a, b, sort.column));
    }
    return result;
}

const ColumnFilter: React.FC<{
    label: string; values: string[]; excluded: Set<string> | undefined; onChange(excluded: Set<string>): void;
}> = ({ label, values, excluded, onChange }) => {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLSpanElement>(null);
    const button = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (!open) {
            return;
        }
        const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) { setOpen(false); } };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [open]);
    const active = !!excluded?.size;
    return (
        <span ref={ref}>
            <button ref={button} className={`filter codicon codicon-filter${active ? '-filled active' : ''}`} aria-label={t('Filter {0}', label)}
                aria-expanded={open} aria-pressed={active} onClick={() => setOpen(!open)} />
            {open && (
                // A list of checkboxes (not a menu: its items are checkboxes); Escape closes it and gives the focus back to its button
                <div className="menu" role="group" aria-label={t('Filter {0}', label)}
                    onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); button.current?.focus(); } }}>
                    <label>
                        <input type="checkbox" checked={!active} onChange={() => onChange(new Set(active ? [] : values))} />
                        {t('(Select all)')}
                    </label>
                    <hr />
                    {values.map(value => (
                        <label key={value}>
                            <input
                                type="checkbox"
                                checked={!excluded?.has(value)}
                                onChange={() => {
                                    const next = new Set(excluded);
                                    if (next.has(value)) {
                                        next.delete(value);
                                    } else {
                                        next.add(value);
                                    }
                                    onChange(next);
                                }}
                            />
                            {value || t('(none)')}
                        </label>
                    ))}
                </div>
            )}
        </span>
    );
};

const COLUMNS: { column: Column; label: string; width: string; filter?: FilterColumn }[] = [
    { column: 'severity', label: '', width: '28px' },
    { column: 'code', label: t('Code'), width: '110px', filter: 'code' },
    { column: 'message', label: t('Description'), width: 'auto' },
    { column: 'project', label: t('Project'), width: '150px', filter: 'project' },
    { column: 'file', label: t('File'), width: '200px', filter: 'file' },
    { column: 'line', label: t('Line'), width: '60px' },
];

const MIN_COLUMN_WIDTH = 30;

const ICONS: Record<ErrorListRow['severity'], string> = { error: 'error', warning: 'warning', info: 'info' };
/** What a screen reader says for a row's icon (the icon differs in shape too, not only in colour) */
const SEVERITY_NAMES: Record<ErrorListRow['severity'], () => string> = { error: () => t('Error'), warning: () => t('Warning'), info: () => t('Message') };

const rowContext = (row: ErrorListRow): string => JSON.stringify({
    webviewSection: ERROR_LIST_ROW_SECTION, errorListRowId: row.id, errorListHasHelp: !!row.codeUrl, preventDefaultContextMenuItems: true,
} satisfies ErrorListRowContext);

/** The text selected in the list (not in the search box), or nothing */
function selectedText(): string {
    const selection = window.getSelection();
    return selection && !selection.isCollapsed ? selection.toString() : '';
}

/** The row the focus is in (a row, or a link in it) */
const focusedRowId = (): string | undefined => (document.activeElement?.closest('tr.row') as HTMLElement | null)?.dataset.rowId;

/**
 * A link opened by the extension (`openUrl`, which opens only http and https), not by the page: the click is stopped before it reaches
 * VS Code's own link handling of the webview, and Enter on the link (a click) does not open the location as Enter on the row does
 */
const Link: React.FC<{ url: string; api: ErrorListApi; children: React.ReactNode }> = ({ url, api, children }) => (
    <a href={url} title={url}
        onClick={e => { e.preventDefault(); e.stopPropagation(); api.postMessage({ type: 'openUrl', url }); }}
        onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); } }}
        onDoubleClick={e => e.stopPropagation()}>
        {children}
    </a>
);

/** The chip and the empty list's text when the list is narrowed to one severity of a node (the Solution Explorer hint's count link, #93) */
const SCOPED: Record<ErrorListRow['severity'], { chip(scope: string): string; none(scope: string): string }> = {
    error: { chip: scope => t('Errors in {0}', scope), none: scope => t('No errors in {0}.', scope) },
    warning: { chip: scope => t('Warnings in {0}', scope), none: scope => t('No warnings in {0}.', scope) },
    info: { chip: scope => t('Messages in {0}', scope), none: scope => t('No messages in {0}.', scope) },
};

export const App: React.FC<{ api: ErrorListApi }> = ({ api }) => {
    const [data, setData] = useState<{ rows: ErrorListRow[]; filter: ErrorListFilter; summary: ErrorListSummary; hasSolution: boolean; scope?: string; scopeSeverity?: ErrorListRow['severity'] }>();
    const [search, setSearch] = useState('');
    const [sort, setSort] = useState<{ column: Column; descending: boolean }>();
    /** Widths the user dragged the column borders to, in px; the others keep their default */
    const [widths, setWidths] = useState<Partial<Record<Column, number>>>({});
    const [excluded, setExcluded] = useState<Partial<Record<FilterColumn, Set<string>>>>({});
    /** The rows shown, for Copy (read by the listeners, which are added once) */
    const rowsRef = useRef<ErrorListRow[]>([]);
    /** The rows are one Tab stop (the current row; its links after it), Up/Down/Home/End/Page Up/Page Down move between them (#202) */
    const body = useRef<HTMLTableSectionElement>(null);
    const rowKeys = useRovingTabIndex(body, { items: 'tr.row', innerControls: true });

    useHostMessages<ErrorListMessage>({
        rows: ({ rows, filter, summary, hasSolution, scope, scopeSeverity }) =>
            setData({ rows, filter, summary, hasSolution, ...(scope !== undefined ? { scope } : {}), ...(scopeSeverity ? { scopeSeverity } : {}) }),
        copy: ({ rowId }) => {
            // Copy of the context menu: the selected text, or else the row it was opened on (from a key: the focused row)
            const text = selectedText();
            const row = rowsRef.current.find(r => r.id === (rowId ?? focusedRowId()));
            if (text || row) {
                api.postMessage({ type: 'copyText', text: text || rowsAsText([row!]) });
            }
        },
    });
    useEffect(() => {
        api.postMessage({ type: 'ready' });
    }, [api]);

    const rows = useMemo(() => data ? visibleRows(data.rows, data.filter, search, excluded, sort) : [], [data, search, excluded, sort]);
    useEffect(() => { rowsRef.current = rows; }, [rows]);

    // Ctrl+C (VS Code runs the page's copy): selected text is copied as it is, a focused row without a selection as Visual Studio copies it
    useEffect(() => {
        const copy = (event: ClipboardEvent) => {
            const row = rowsRef.current.find(r => r.id === focusedRowId());
            if (selectedText() || !row || !event.clipboardData) {
                return;
            }
            event.clipboardData.setData('text/plain', rowsAsText([row]));
            event.preventDefault();
        };
        document.addEventListener('copy', copy);
        return () => document.removeEventListener('copy', copy);
    }, []);
    const valuesOf = (column: FilterColumn) => [...new Set((data?.rows ?? []).map(row => row[column] ?? ''))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    if (!data) {
        return null;
    }
    const { filter, summary } = data;
    const toggle = (severity: keyof ErrorListFilter, icon: string, counted: string, word: string) => (
        <button className="toggle" aria-pressed={filter[severity]} onClick={() => api.postMessage({ type: 'toggle', severity })}
            title={t('{0} {1}s, also in the Solution Explorer', filter[severity] ? t('Hide') : t('Show'), t(word))}>
            <span className={`codicon codicon-${icon} ${icon}`} />{counted}
        </button>
    );
    const open = (row: ErrorListRow) => api.postMessage({ type: 'open', filePath: row.filePath, line: row.line, column: row.column });
    /** A right-click selects the row as in Visual Studio; selected text stays only when the click is on it, so Copy copies what was clicked */
    const contextMenu = (event: React.MouseEvent<HTMLTableRowElement>) => {
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed) {
            const target = event.target as Node;
            if (Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i)).some(range => range.intersectsNode(target))) {
                // focusing the row could drop the selection
                return;
            }
            selection.removeAllRanges();
        }
        event.currentTarget.focus();
    };
    const startResize = (column: Column, event: React.MouseEvent<HTMLElement>) => {
        event.preventDefault();
        event.stopPropagation();
        const startX = event.clientX;
        const startWidth = event.currentTarget.parentElement?.getBoundingClientRect().width ?? 0;
        const move = (moved: MouseEvent) => setWidths(current => ({ ...current, [column]: Math.max(MIN_COLUMN_WIDTH, startWidth + moved.clientX - startX) }));
        const stop = () => {
            document.removeEventListener('mousemove', move);
            document.removeEventListener('mouseup', stop);
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', stop);
    };
    const resetWidth = (column: Column) => setWidths(current => {
        const { [column]: _removed, ...rest } = current;
        return rest;
    });
    /** Enter opens the row's place (the list's keys move between the rows: `rowKeys`) */
    const rowKey = (e: React.KeyboardEvent<HTMLTableRowElement>, row: ErrorListRow) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) {
            open(row);
        }
    };
    const sortBy = (column: Column) => setSort(current => current?.column === column ? { column, descending: !current.descending } : { column, descending: false });

    const hiddenBySeverity = data.rows.filter(row => !filter[SHOWN[row.severity]]).length;
    const empty = data.rows.length === 0
        ? data.scope !== undefined
            ? data.scopeSeverity ? SCOPED[data.scopeSeverity].none(data.scope) : t('No errors, warnings or messages in {0}.', data.scope)
            : t('No errors, warnings or messages. Build the solution to check every file.')
        : rows.length === 0
            ? hiddenBySeverity === data.rows.length
                ? (hiddenBySeverity === 1 ? t('{0} entry hidden by the toggles.', hiddenBySeverity) : t('{0} entries hidden by the toggles.', hiddenBySeverity))
                : t('No entries match the search or the filters.')
            : undefined;

    return (
        <>
            <div className="toolbar">
                {toggle('errors', 'error', t(summary.errors === 1 ? '{0} Error' : '{0} Errors', summary.errors), 'Error')}
                {toggle('warnings', 'warning', t(summary.warnings === 1 ? '{0} Warning' : '{0} Warnings', summary.warnings), 'Warning')}
                {toggle('infos', 'info', t(summary.infos === 1 ? '{0} Message' : '{0} Messages', summary.infos), 'Message')}
                {data.scope !== undefined && (
                    <button className="toggle scope" onClick={() => api.postMessage({ type: 'clearScope' })} title={t('Show the whole solution again')}>
                        {data.scopeSeverity ? SCOPED[data.scopeSeverity].chip(data.scope) : data.scope}<span className="codicon codicon-close" />
                    </button>
                )}
                <span className="search">
                    <input type="text" placeholder={t('Search Error List')} aria-label={t('Search Error List')} value={search} onChange={e => setSearch(e.target.value)} />
                </span>
            </div>
            <table>
                <colgroup>{COLUMNS.map(c => <col key={c.column} style={{ width: widths[c.column] !== undefined ? `${widths[c.column]}px` : c.width }} />)}</colgroup>
                <thead>
                    <tr>
                        {COLUMNS.map(c => (
                            <th key={c.column} aria-sort={sort?.column === c.column ? (sort.descending ? 'descending' : 'ascending') : undefined}>
                                <span className="sort" onClick={() => sortBy(c.column)} role="button" tabIndex={0} aria-label={t('Sort by {0}', c.label || t('severity'))}
                                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sortBy(c.column); } }}>
                                    {c.label}
                                    {sort?.column === c.column && <span className={`codicon codicon-chevron-${sort.descending ? 'down' : 'up'}`} />}
                                </span>
                                <span className="resizer" role="separator" aria-orientation="vertical" aria-label={t('Resize {0} column', c.label || t('severity'))}
                                    title={t('Drag to resize, double-click to reset')} onMouseDown={e => startResize(c.column, e)} onDoubleClick={() => resetWidth(c.column)} />
                                {c.filter && (
                                    <ColumnFilter label={c.label} values={valuesOf(c.filter)} excluded={excluded[c.filter]}
                                        onChange={next => setExcluded(current => ({ ...current, [c.filter!]: next }))} />
                                )}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody ref={body} onKeyDown={rowKeys}>
                    {rows.map(row => (
                        <tr key={row.id} className="row" data-row-id={row.id} data-vscode-context={rowContext(row)}
                            onDoubleClick={() => open(row)} onKeyDown={e => rowKey(e, row)} onContextMenu={contextMenu}>
                            <td><span className={`codicon codicon-${ICONS[row.severity]} ${row.severity}`} role="img" aria-label={SEVERITY_NAMES[row.severity]()} /></td>
                            <td>{row.code && row.codeUrl ? <Link url={row.codeUrl} api={api}>{row.code}</Link> : row.code}</td>
                            <td title={row.message}>
                                {messageParts(row.message.split('\n')[0]).map((part, index) =>
                                    typeof part === 'string' ? part : <Link key={index} url={part.url} api={api}>{part.url}</Link>)}
                            </td>
                            <td title={row.project}>{row.project}</td>
                            <td title={row.filePath}>{row.file}</td>
                            <td>{row.line}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {empty && <div className="empty">{empty}</div>}
        </>
    );
};
