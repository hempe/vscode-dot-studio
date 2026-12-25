import React, { useEffect, useState } from 'react';
import type {
    EditorConfigAnalyzerRow, EditorConfigMessage, EditorConfigNamingRow, EditorConfigRequest, EditorConfigSettingRow, EditorConfigSeverity, EditorConfigState,
} from '../../types/editorConfig';
import { t } from '../shared/i18n';
import { useHostMessages } from '../shared/useHostMessages';

export interface EditorConfigApi {
    postMessage(message: EditorConfigRequest): void;
}

type Tab = 'whitespace' | 'codeStyle' | 'naming' | 'analyzers';

// Visual Studio's EditorConfig designer: tabs, a search box and a grid grouped by category, in VS Code's colours
const CSS = `
#root { max-width: none; }
.ec-tabs { display: flex; flex-wrap: wrap; gap: 4px 24px; margin: 16px 0 12px; }
.ec-tab { background: none; border: none; border-bottom: 2px solid transparent; color: var(--vscode-foreground); font: inherit; font-size: 1.15em; padding: 2px 0 4px; cursor: pointer; opacity: 0.8; }
.ec-tab[aria-selected=true] { border-bottom-color: var(--vscode-panelTitle-activeBorder, var(--vscode-focusBorder)); opacity: 1; }
.ec-tab:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
.ec-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin: 0 0 8px; }
.ec-toolbar input[type=text] { width: 420px; max-width: 100%; flex: none; }
.ec-link { background: none; border: none; padding: 0; color: var(--vscode-textLink-foreground); font: inherit; cursor: pointer; }
.ec-link:hover { text-decoration: underline; }
.ec-note { color: var(--vscode-descriptionForeground); margin: 4px 0 8px; }
table.ec { border-collapse: collapse; width: 100%; table-layout: fixed; }
table.ec th { text-align: left; font-weight: normal; color: var(--vscode-descriptionForeground); padding: 4px 6px; border-bottom: 1px solid var(--vscode-panel-border); }
table.ec td { padding: 2px 6px; vertical-align: middle; overflow: hidden; text-overflow: ellipsis; }
table.ec tr.ec-row:hover td { background: var(--vscode-list-hoverBackground); }
table.ec td.ec-description { padding-left: 28px; }
table.ec select { width: 100%; }
table.ec .ec-location { color: var(--vscode-descriptionForeground); white-space: nowrap; }
.ec-group { background: none; border: none; color: var(--vscode-foreground); font: inherit; font-weight: 600; cursor: pointer; padding: 6px 0 2px; display: flex; gap: 6px; align-items: center; }
.ec-group:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
.ec-count { font-weight: 600; }
.ec-empty { color: var(--vscode-descriptionForeground); padding: 8px 0; }
`;

const SEVERITIES: Array<{ value: EditorConfigSeverity; label: () => string }> = [
    { value: 'none', label: () => t('Disabled') },
    { value: 'silent', label: () => t('Refactoring Only') },
    { value: 'suggestion', label: () => t('Suggestion') },
    { value: 'warning', label: () => t('Warning') },
    { value: 'error', label: () => t('Error') },
];

/** Visual Studio leaves out Disabled for code-style options: they are turned off by their value */
const CODE_STYLE_SEVERITIES = SEVERITIES.filter(severity => severity.value !== 'none');

const locationText = (location: string) => location || t('Default');

/**
 * A severity drop-down. Code Style has no Disabled (Visual Studio turns a style off by its value), but a file that says `none` shows it
 * as it is rather than as Refactoring Only, so a change of the value keeps it. Analyzers offer Default: the rule's own severity.
 */
const SeveritySelect: React.FC<{
    value?: EditorConfigSeverity; label: string; testId: string; withDisabled: boolean; withDefault?: boolean; onChange(severity: EditorConfigSeverity | 'default'): void;
}> = ({ value, label, testId, withDisabled, withDefault = false, onChange }) => (
    <select aria-label={label} data-testid={testId} value={value ?? 'default'} onChange={event => onChange(event.target.value as EditorConfigSeverity | 'default')}>
        {withDefault && <option value="default">{t('Default')}</option>}
        {(withDisabled || value === 'none' ? SEVERITIES : CODE_STYLE_SEVERITIES).map(severity => <option key={severity.value} value={severity.value}>{severity.label()}</option>)}
    </select>
);

/** Rows in their groups, as Visual Studio's grid shows them: a group header with its count, collapsible (the groups sorted by name) */
function grouped<T>(rows: readonly T[], groupOf: (row: T) => string): Array<[string, T[]]> {
    const groups = new Map<string, T[]>();
    for (const row of rows) {
        const group = groupOf(row);
        groups.set(group, [...groups.get(group) ?? [], row]);
    }
    return [...groups];
}

const GroupHeader: React.FC<{ name: string; count: number; span: number; open: boolean; toggle(): void }> = ({ name, count, span, open, toggle }) => (
    <tr>
        <td colSpan={span}>
            <button className="ec-group" aria-expanded={open} onClick={toggle}>
                <span aria-hidden="true">{open ? '▾' : '▸'}</span>
                <span>{name}</span>
                <span className="ec-count">({count})</span>
            </button>
        </td>
    </tr>
);

const SettingsGrid: React.FC<{ rows: EditorConfigSettingRow[]; severities: boolean; post(request: EditorConfigRequest): void }> = ({ rows, severities, post }) => {
    const [closed, setClosed] = useState<Set<string>>(new Set());
    const span = severities ? 4 : 3;
    return (
        <table className="ec">
            <colgroup>
                <col style={{ width: severities ? '44%' : '52%' }} />
                <col style={{ width: severities ? '22%' : '28%' }} />
                {severities && <col style={{ width: '16%' }} />}
                <col />
            </colgroup>
            <thead>
                <tr>
                    <th>{t('Description')}</th>
                    <th>{t('Value')}</th>
                    {severities && <th>{t('Severity')}</th>}
                    <th>{t('Location')}</th>
                </tr>
            </thead>
            <tbody>
                {grouped(rows, row => row.group).sort(([a], [b]) => a.localeCompare(b, document.documentElement.lang || undefined)).map(([group, items]) => (
                    <React.Fragment key={group}>
                        <GroupHeader name={group} count={items.length} span={span} open={!closed.has(group)}
                            toggle={() => setClosed(current => {
                                const next = new Set(current);
                                if (!next.delete(group)) {
                                    next.add(group);
                                }
                                return next;
                            })} />
                        {!closed.has(group) && items.map(row => (
                            <tr key={row.id} className="ec-row" data-testid={`setting-${row.id}`}>
                                <td className="ec-description" title={row.key}>{row.description}</td>
                                <td>
                                    {row.control === 'checkbox'
                                        ? <input type="checkbox" aria-label={row.description} data-testid={`value-${row.id}`} checked={row.value === 'true'}
                                            onChange={event => post({ type: 'setValue', id: row.id, value: String(event.target.checked) })} />
                                        : (
                                            <select aria-label={row.description} data-testid={`value-${row.id}`} value={row.value}
                                                onChange={event => post({ type: 'setValue', id: row.id, value: event.target.value })}>
                                                {row.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                                            </select>
                                        )}
                                </td>
                                {severities && (
                                    <td>
                                        {row.severity && <SeveritySelect value={row.severity} withDisabled={false} label={t('Severity of {0}', row.description)} testId={`severity-${row.id}`}
                                            onChange={severity => severity !== 'default' && post({ type: 'setSeverity', id: row.id, severity })} />}
                                    </td>
                                )}
                                <td className="ec-location" title={locationText(row.location)}>{locationText(row.location)}</td>
                            </tr>
                        ))}
                    </React.Fragment>
                ))}
            </tbody>
        </table>
    );
};

const NamingGrid: React.FC<{ rows: EditorConfigNamingRow[]; styles: string[]; post(request: EditorConfigRequest): void }> = ({ rows, styles, post }) => (
    <table className="ec">
        <colgroup>
            <col style={{ width: '30%' }} />
            <col style={{ width: '30%' }} />
            <col style={{ width: '18%' }} />
            <col />
        </colgroup>
        <thead>
            <tr>
                <th>{t('Type')}</th>
                <th>{t('Naming Style')}</th>
                <th>{t('Severity')}</th>
                <th>{t('Location')}</th>
            </tr>
        </thead>
        <tbody>
            {rows.map(row => (
                <tr key={row.rule} className="ec-row" data-testid={`naming-${row.rule}`}>
                    <td title={row.rule}>{row.symbols}</td>
                    <td>
                        <select aria-label={t('Style of {0}', row.symbols)} data-testid={`style-${row.rule}`} value={row.style}
                            onChange={event => post({ type: 'setNamingStyle', rule: row.rule, style: event.target.value })}>
                            {(styles.includes(row.style) ? styles : [row.style, ...styles]).map(style => <option key={style} value={style}>{style}</option>)}
                        </select>
                    </td>
                    <td>
                        <SeveritySelect value={row.severity} withDisabled label={t('Severity of {0}', row.symbols)} testId={`severity-${row.rule}`}
                            onChange={severity => severity !== 'default' && post({ type: 'setNamingSeverity', rule: row.rule, severity })} />
                    </td>
                    <td className="ec-location" title={locationText(row.location)}>{locationText(row.location)}</td>
                </tr>
            ))}
        </tbody>
    </table>
);

const AnalyzerGrid: React.FC<{ rows: EditorConfigAnalyzerRow[]; post(request: EditorConfigRequest): void }> = ({ rows, post }) => {
    const [closed, setClosed] = useState<Set<string>>(new Set());
    return (
        <table className="ec">
            <colgroup>
                <col style={{ width: '12%' }} />
                <col style={{ width: '48%' }} />
                <col style={{ width: '18%' }} />
                <col />
            </colgroup>
            <thead>
                <tr>
                    <th>{t('ID')}</th>
                    <th>{t('Title')}</th>
                    <th>{t('Severity')}</th>
                    <th>{t('Location')}</th>
                </tr>
            </thead>
            <tbody>
                {grouped(rows, row => row.category).sort(([a], [b]) => a.localeCompare(b)).map(([category, items]) => (
                    <React.Fragment key={category}>
                        <GroupHeader name={category} count={items.length} span={4} open={!closed.has(category)}
                            toggle={() => setClosed(current => {
                                const next = new Set(current);
                                if (!next.delete(category)) {
                                    next.add(category);
                                }
                                return next;
                            })} />
                        {!closed.has(category) && items.map(row => (
                            <tr key={row.id} className="ec-row" data-testid={`analyzer-${row.id}`}>
                                <td className="ec-description">{row.id}</td>
                                <td title={row.title}>{row.title}</td>
                                <td>
                                    <SeveritySelect value={row.severity} withDisabled withDefault label={t('Severity of {0}', row.id)} testId={`severity-${row.id}`}
                                        onChange={severity => post({ type: 'setAnalyzerSeverity', id: row.id, severity })} />
                                </td>
                                <td className="ec-location" title={locationText(row.location)}>{locationText(row.location)}</td>
                            </tr>
                        ))}
                    </React.Fragment>
                ))}
            </tbody>
        </table>
    );
};

const matches = (needle: string, ...texts: Array<string | undefined>) => !needle || texts.some(text => text?.toLowerCase().includes(needle));

export const App: React.FC<{ api: EditorConfigApi }> = ({ api }) => {
    const [state, setState] = useState<EditorConfigState>();
    const [refused, setRefused] = useState<string>();
    const [tab, setTab] = useState<Tab>('whitespace');
    const [search, setSearch] = useState('');

    useHostMessages<EditorConfigMessage>({
        state: message => setState(message.state),
        refused: message => setRefused(message.message),
    });
    useEffect(() => {
        api.postMessage({ type: 'ready' });
    }, [api]);

    const post = (request: EditorConfigRequest) => {
        setRefused(undefined);
        api.postMessage(request);
    };

    if (!state) {
        return <style>{CSS}</style>;
    }
    const needle = search.trim().toLowerCase();
    const settingMatches = (row: EditorConfigSettingRow) => matches(needle, row.description, row.group, row.key, ...row.options.map(option => option.label));
    const tabs: Array<{ id: Tab; label: string }> = [
        { id: 'whitespace', label: t('Whitespace') },
        { id: 'codeStyle', label: t('Code Style') },
        { id: 'naming', label: t('Naming Style') },
        { id: 'analyzers', label: t('Analyzers') },
    ];
    const content = () => {
        switch (tab) {
            case 'whitespace':
                return <SettingsGrid rows={state.whitespace.filter(settingMatches)} severities={false} post={post} />;
            case 'codeStyle':
                return <SettingsGrid rows={state.codeStyle.filter(settingMatches)} severities post={post} />;
            case 'naming':
                return <NamingGrid rows={state.naming.filter(row => matches(needle, row.symbols, row.style, row.rule))} styles={state.namingStyles} post={post} />;
            case 'analyzers':
                return (
                    <>
                        {state.analyzersLoading && <p className="ec-note" role="status">{t('Reading the analyzer rules of the .NET SDK...')}</p>}
                        {state.analyzersNote && <p className="ec-note">{state.analyzersNote}</p>}
                        <AnalyzerGrid rows={state.analyzers.filter(row => matches(needle, row.id, row.title, row.category))} post={post} />
                    </>
                );
        }
    };
    return (
        <>
            <style>{CSS}</style>
            <div className="ec-tabs" role="tablist" aria-label={state.file}>
                {tabs.map(item => (
                    <button key={item.id} role="tab" className="ec-tab" aria-selected={tab === item.id} data-testid={`tab-${item.id}`}
                        onClick={() => setTab(item.id)}>{item.label}</button>
                ))}
            </div>
            <div className="ec-toolbar">
                <input type="text" aria-label={t('Search Settings')} placeholder={t('Search Settings')} value={search} onChange={event => setSearch(event.target.value)} />
                <button className="ec-link" onClick={() => post({ type: 'openText' })}>{t('Open in Text Editor')}</button>
            </div>
            {refused && <div className="error" role="alert">{refused}</div>}
            <div role="tabpanel">{content()}</div>
        </>
    );
};
