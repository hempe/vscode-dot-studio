import React, { useRef } from 'react';
import { Select, SelectOption } from './Select';
import { Codicon } from './Codicon';
import { t } from './i18n';
import { useRovingTabIndex } from './rovingFocus';

// The pieces of the wizard tabs (Add New Item, Add New Project, Add New Scaffolded Item): one look for all of them.
// Their CSS classes are in the form shell (providers/views/PanelWebview.ts).

/** The first page: a search box and the category above, the list and the selected entry's details below */
export const WizardChooser: React.FC<{
    searchPlaceholder: string;
    search: string;
    onSearch(value: string): void;
    categories: readonly SelectOption[];
    category: string;
    onCategory(value: string): void;
    /** Visual Studio's language filter of Add New Project, before the category; none where the list has one language */
    languages?: readonly SelectOption[];
    language?: string;
    onLanguage?(value: string): void;
    /** The list keeps its height when it has few entries (the buttons stay where they are with a long list) */
    fill?: boolean;
    listLabel: string;
    list: React.ReactNode;
    details: React.ReactNode;
}> = ({ searchPlaceholder, search, onSearch, categories, category, onCategory, languages, language, onLanguage, fill, listLabel, list, details }) => {
    // The list is one Tab stop (the selected entry), the arrow keys and type-to-find move and select, as Visual Studio's (#202)
    const listBox = useRef<HTMLDivElement>(null);
    const listKeys = useRovingTabIndex(listBox, {
        items: '[role=option]',
        initial: items => items.find(item => item.getAttribute('aria-selected') === 'true'),
        onMove: item => item.click(),
        name: item => item.dataset.name ?? item.textContent ?? '',
    });
    return (
        <>
            <div className="toolbar">
                <input type="text" placeholder={searchPlaceholder} aria-label={searchPlaceholder} value={search} onChange={e => onSearch(e.target.value)} autoFocus />
                {languages && onLanguage && <Select aria-label={t('Language')} value={language ?? ''} onChange={onLanguage} options={languages} />}
                <Select aria-label={t('Category')} value={category} onChange={onCategory} options={categories} />
            </div>
            <div className="layout">
                <div className={fill ? 'templates fill' : 'templates'}>
                    <div ref={listBox} role="listbox" aria-label={listLabel} onKeyDown={listKeys}>{list}</div>
                </div>
                <div className="details">{details}</div>
            </div>
        </>
    );
};

/** An entry of the list: selected with a click, chosen with a double click */
export const WizardRow: React.FC<{
    selected: boolean;
    onSelect(): void;
    onConfirm(): void;
    /** A codicon before the name */
    icon?: string;
    name: string;
    meta?: string;
}> = ({ selected, onSelect, onConfirm, icon, name, meta }) => (
    <button className="template" role="option" aria-selected={selected} data-name={name} onClick={onSelect} onDoubleClick={onConfirm}>
        {icon && <Codicon icon={icon} className="template-icon" />}
        {name}
        {meta && <span className="meta">{meta}</span>}
    </button>
);

/** Back, Cancel and the main action, at the end of the page */
export const ButtonBar: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="buttons">{children}</div>;
