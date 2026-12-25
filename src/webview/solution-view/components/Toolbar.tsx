import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ToolbarAction, ToolbarChoice, ToolbarState } from '../../../types/toolbar';
import { MenuButton, MenuItem } from '../../shared/MenuButton';
import { t } from '../../shared/i18n';
import { DEFAULT_WIDTHS, DROPDOWN_MIN_WIDTH, OverflowButton, ROW_ORDER, TOOLBAR_GAP, TOOLBAR_PADDING, overflowButtons } from './toolbarOverflow';

interface ToolbarProps {
    state: ToolbarState | null;
    onAction: (action: ToolbarAction) => void;
    /** A choice of the configuration menu */
    onChoose: (choice: ToolbarChoice, value: string) => void;
}

const buttonStyle: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: '4px', height: '22px', minWidth: '22px', padding: '0 4px',
    border: '1px solid transparent', borderRadius: '5px', background: 'transparent', color: 'var(--vscode-foreground)',
    cursor: 'pointer', fontSize: '12px', fontFamily: 'inherit', whiteSpace: 'nowrap', flexShrink: 0,
};

/** A dropdown shrinks before any button moves, down to DROPDOWN_MIN_WIDTH: its text ends with an ellipsis, the tooltip has all of it */
const dropdownWrapperStyle: React.CSSProperties = { flex: '0 1 auto', minWidth: `${DROPDOWN_MIN_WIDTH}px` };
const dropdownStyle: React.CSSProperties = { ...buttonStyle, flexShrink: 1, minWidth: `${DROPDOWN_MIN_WIDTH}px`, maxWidth: '100%', overflow: 'hidden' };
const dropdownTextStyle: React.CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 };

const icon = (name: string) => <span className={`codicon codicon-${name}`} aria-hidden="true" style={{ flexShrink: 0 }} />;

const startItems = (): readonly MenuItem[] => [
    { id: 'debug', label: t('Start Debugging') },
    { id: 'startWithoutDebugging', label: t('Start Without Debugging') },
    { id: 'startWithHotReload', label: t('Start with dotnet watch (Hot Reload)') },
    { id: 'attachToProcess', label: t('Attach to Process...'), separatorBefore: true },
];

const moreItems = (): readonly MenuItem[] => [
    { id: 'openSolution', label: t('Open Solution...') },
    { id: 'openRecent', label: t('Recent Projects and Solutions...') },
    { id: 'newSolution', label: t('Create New Project...') },
    { id: 'options', label: t('Options...'), separatorBefore: true },
];

/**
 * The `...` menu: the buttons that don't fit on the row (in the row's order, with their labels; the switches with their state,
 * Start with the other ways to start), then its own entries
 */
export function moreMenuItems(moved: readonly OverflowButton[], state: ToolbarState | null): MenuItem[] {
    const labels: Record<Exclude<OverflowButton, 'start'>, string> = {
        sync: t('Sync with Active Document'), refresh: t('Refresh'), showAllFiles: t('Show All Files'),
        previewSelectedItems: t('Preview Selected Items'), collapseAll: t('Collapse All'),
    };
    const items: MenuItem[] = [];
    let afterStart = false;
    for (const button of ROW_ORDER.filter(each => moved.includes(each))) {
        if (button === 'start') {
            items.push(...startItems());
            afterStart = true;
            continue;
        }
        const on = button === 'showAllFiles' ? !!state?.showAllFiles : button === 'previewSelectedItems' ? !!state?.previewSelectedItems : undefined;
        items.push({ id: button, label: labels[button], separatorBefore: afterStart, ...(on === undefined ? {} : { checked: on, toggle: true }) });
        afterStart = false;
    }
    return [...items, ...moreItems().map((item, index) => index === 0 && items.length > 0 ? { ...item, separatorBefore: true } : item)];
}

/** The configuration menu like Visual Studio's dropdown: the solution's configurations, the platforms when there are several, and the rest */
function configurationItems(state: ToolbarState | null): MenuItem[] {
    const configurations = state?.configurations ?? ['Debug', 'Release'];
    const platforms = state?.platforms ?? [];
    return [
        ...configurations.map(name => ({ id: `configuration:${name}`, label: name, checked: name === (state?.activeConfiguration ?? 'Debug') })),
        ...(platforms.length > 1 ? platforms.map((name, index) => ({ id: `platform:${name}`, label: name, checked: name === state?.activePlatform, separatorBefore: index === 0 })) : []),
        { id: 'startupProfile', label: t('Startup Profile...'), separatorBefore: true },
        { id: 'configurationManager', label: t('Configuration Manager...') },
    ];
}

/** The framework menu: the startup project's target frameworks (Auto first), then the startup profiles */
function frameworkItems(state: ToolbarState | null): MenuItem[] {
    return [
        ...(state?.frameworks ?? []).map(option => ({ id: `framework:${option.value}`, label: option.label, checked: option.checked })),
        { id: 'startupProfile', label: t('Startup Profile...'), separatorBefore: !!state?.frameworks?.length },
    ];
}

const sameButtons = (a: readonly OverflowButton[], b: readonly OverflowButton[]) => a.length === b.length && a.every((button, index) => button === b[index]);

/**
 * The Solution Explorer's toolbar, a row above the tree like Visual Studio's: the title bar of a narrow view (the secondary
 * side bar) hides its icons. Left: what is built and run (configuration, framework or startup profile). Right: Start (one button,
 * the arrow opens the other ways to start), the tree's own buttons, and a menu for the rest. The row stays one line (#141): on a
 * narrow side bar the dropdowns shrink first, then buttons move into the `...` menu (toolbarOverflow.ts says which and when).
 */
export const Toolbar: React.FC<ToolbarProps> = ({ state, onAction, onChoose }) => {
    const pick = (id: string) => {
        const [kind, ...rest] = id.split(':');
        if (kind === 'configuration') {
            onChoose('setConfiguration', rest.join(':'));
        } else if (kind === 'platform') {
            onChoose('setPlatform', rest.join(':'));
        } else if (kind === 'framework') {
            onChoose('setFramework', rest.join(':'));
        } else {
            onAction(id as ToolbarAction);
        }
    };
    const act = (id: string) => onAction(id as ToolbarAction);
    const pressed = !!state?.showAllFiles;
    const previewing = !!state?.previewSelectedItems;

    // Which buttons are in the `...` menu: decided from the row's width (which its content doesn't change) and each button's
    // width, measured while it is shown (a button keeps its width), so moving one doesn't change the next decision: no loop
    const row = useRef<HTMLDivElement>(null);
    const widths = useRef<Record<OverflowButton | 'more', number>>({ ...DEFAULT_WIDTHS });
    const [moved, setMoved] = useState<readonly OverflowButton[]>([]);
    const fit = useCallback(() => {
        const element = row.current;
        if (!element) {
            return;
        }
        for (const item of element.querySelectorAll<HTMLElement>('[data-overflow]')) {
            const width = item.getBoundingClientRect().width;
            if (width > 0) {
                widths.current[item.dataset.overflow as OverflowButton | 'more'] = width;
            }
        }
        const next = overflowButtons({ available: element.clientWidth - TOOLBAR_PADDING, more: widths.current.more, buttons: widths.current });
        setMoved(previous => sameButtons(previous, next) ? previous : next);
    }, []);
    // After every render (a new configuration name, a button back in the row), before it is painted: no flicker
    useLayoutEffect(fit);
    useEffect(() => {
        const element = row.current;
        if (!element || typeof ResizeObserver === 'undefined') {
            return;
        }
        const observer = new ResizeObserver(() => fit());
        observer.observe(element);
        return () => observer.disconnect();
    }, [fit]);
    const shown = (button: OverflowButton) => !moved.includes(button);
    const configuration = state?.configuration ?? 'Debug';
    const startup = state?.startup ?? t('Auto');

    return (
        <div ref={row} role="toolbar" aria-label={t('Solution Explorer')} style={{
            display: 'flex', flexWrap: 'nowrap', alignItems: 'center', gap: `${TOOLBAR_GAP}px`, padding: `0px ${TOOLBAR_PADDING / 2}px`, flexShrink: 0, minWidth: 0,
            background: 'var(--vscode-sideBar-background)',
        }}>
            <MenuButton label={t('Solution Configuration: {0}', configuration)} title={t('Solution Configuration: {0}', configuration)} items={configurationItems(state)} onSelect={pick} align="left"
                className="toolbar-button" style={dropdownStyle} wrapperStyle={dropdownWrapperStyle}>
                <span style={dropdownTextStyle}>{configuration}</span>
                {icon('chevron-down')}
            </MenuButton>
            <MenuButton label={t('Target Framework or Startup Profile: {0}', startup)} title={t('Target Framework or Startup Profile: {0}', startup)} items={frameworkItems(state)} onSelect={pick} align="left"
                className="toolbar-button" style={dropdownStyle} wrapperStyle={dropdownWrapperStyle}>
                <span style={dropdownTextStyle}>{startup}</span>
                {icon('chevron-down')}
            </MenuButton>
            <span style={{ flex: 1 }} />
            {shown('start') && (
                <span data-overflow="start" style={{ display: 'inline-flex', flexShrink: 0 }}>
                    <button type="button" className="toolbar-button" title={t('Start Debugging')} aria-label={t('Start Debugging')}
                        style={{ ...buttonStyle, color: 'var(--vscode-debugIcon-startForeground, var(--vscode-foreground))' }} onClick={() => onAction('debug')}>
                        {icon('debug-start')}
                    </button>
                    <MenuButton label={t('More ways to start')} items={startItems()} onSelect={act} className="toolbar-button" style={{ ...buttonStyle, minWidth: '16px', padding: '0 2px' }}>
                        {icon('chevron-down')}
                    </MenuButton>
                </span>
            )}
            {shown('sync') && (
                <button type="button" data-overflow="sync" className="toolbar-button" title={t('Sync with Active Document: show the file open in the editor in the tree')}
                    aria-label={t('Sync with Active Document')} style={buttonStyle} onClick={() => onAction('sync')}>
                    {icon('target')}
                </button>
            )}
            {shown('refresh') && (
                <button type="button" data-overflow="refresh" className="toolbar-button" title={t('Refresh: read the solution and its projects again')} aria-label={t('Refresh')}
                    style={buttonStyle} onClick={() => onAction('refresh')}>
                    {icon('refresh')}
                </button>
            )}
            {shown('showAllFiles') && (
                <button type="button" data-overflow="showAllFiles" className="toolbar-button" title={t('Show All Files')} aria-label={t('Show All Files')} aria-pressed={pressed}
                    style={{ ...buttonStyle, ...(pressed ? { background: 'var(--vscode-toolbar-activeBackground)' } : {}) }} onClick={() => onAction('showAllFiles')}>
                    {icon('files')}
                </button>
            )}
            {shown('previewSelectedItems') && (
                <button type="button" data-overflow="previewSelectedItems" className="toolbar-button" title={t('Preview Selected Items')} aria-label={t('Preview Selected Items')}
                    aria-pressed={previewing} style={{ ...buttonStyle, ...(previewing ? { background: 'var(--vscode-toolbar-activeBackground)' } : {}) }}
                    onClick={() => onAction('previewSelectedItems')}>
                    {icon('open-preview')}
                </button>
            )}
            {shown('collapseAll') && (
                <button type="button" data-overflow="collapseAll" className="toolbar-button" title={t('Collapse All')} aria-label={t('Collapse All')} style={buttonStyle}
                    onClick={() => onAction('collapseAll')}>
                    {icon('collapse-all')}
                </button>
            )}
            <span data-overflow="more" style={{ display: 'inline-flex', flexShrink: 0 }}>
                <MenuButton label={t('More')} items={moreMenuItems(moved, state)} onSelect={act} className="toolbar-button" style={buttonStyle}>
                    {icon('ellipsis')}
                </MenuButton>
            </span>
        </div>
    );
};
