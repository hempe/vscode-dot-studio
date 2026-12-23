import React, { useEffect, useRef, useState } from 'react';
import { ConfigurationManagerProject, ConfigurationManagerRequest } from '../../types/configurationManager';
import { Select } from '../shared/Select';
import { t } from '../shared/i18n';

type Part = 'configuration' | 'platform';

/** The platforms Visual Studio offers a .NET project in its New Project Platform dialog */
const KNOWN_PLATFORMS = ['x64', 'x86', 'ARM64', 'ARM32', 'Any CPU'];

/** Platform names compare without case and spaces (the project file's AnyCPU is the solution's Any CPU) */
const same = (part: Part, a: string, b: string) => part === 'platform'
    ? a.replace(/\s+/g, '').toLowerCase() === b.replace(/\s+/g, '').toLowerCase()
    : a.trim().toLowerCase() === b.trim().toLowerCase();

const EMPTY = '';

/** The dialog opens below the grid: brought into view, which a long project list would hide it behind */
function useShown(): React.RefObject<HTMLElement | null> {
    const ref = useRef<HTMLElement>(null);
    // A block body: Chromium's scrollIntoView returns a promise, which React would take for the cleanup and call ("destroy is not a function")
    useEffect(() => { ref.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
    return ref;
}

interface NewProps {
    part: Part;
    project: ConfigurationManagerProject;
    /** What the grid row shows for the project: the default of Copy settings from */
    current: string;
    /** The solution pair the grid shows */
    configuration: string;
    platform: string;
    post(request: ConfigurationManagerRequest): void;
    onClose(): void;
}

/** Visual Studio's New Project Configuration / New Project Platform, from a project's <New...> in the grid */
export const NewProjectEntry: React.FC<NewProps> = ({ part, project, current, configuration, platform, post, onClose }) => {
    const names = part === 'configuration' ? project.configurations : project.platforms;
    const available = KNOWN_PLATFORMS.filter(name => !names.some(existing => same(part, existing, name)));
    const [name, setName] = useState(part === 'platform' ? (available.find(known => same(part, known, platform)) ?? available[0] ?? '') : '');
    const [copyFrom, setCopyFrom] = useState(names.find(existing => same(part, existing, current)) ?? names[0] ?? EMPTY);
    const [createSolution, setCreateSolution] = useState(true);
    const shown = useShown();
    const title = part === 'configuration' ? t('New Project Configuration: {0}', project.name) : t('New Project Platform: {0}', project.name);

    const submit = () => {
        const trimmed = name.trim();
        if (!trimmed) {
            return;
        }
        const copy = copyFrom === EMPTY ? undefined : copyFrom;
        post(part === 'configuration'
            ? { type: 'addProjectConfiguration', project: project.path, name: trimmed, copyFrom: copy, createSolutionConfigurations: createSolution, configuration, platform }
            : { type: 'addProjectPlatform', project: project.path, name: trimmed, copyFrom: copy, createSolutionPlatforms: createSolution, configuration, platform });
        onClose();
    };

    return (
        <section ref={shown} className="dialog" role="dialog" aria-label={title} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
            <h2>{title}</h2>
            <div className="field">
                {part === 'configuration' ? (
                    <>
                        <label htmlFor="new-project-entry">{t('Name')}</label>
                        <input id="new-project-entry" type="text" aria-label={t('Name')} value={name} autoFocus
                            onChange={e => setName(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') { submit(); } }} />
                    </>
                ) : (
                    <>
                        <label htmlFor="new-project-entry">{t('New platform')}</label>
                        <Select id="new-project-entry" aria-label={t('New platform')} value={name} onChange={setName}
                            options={available.map(known => ({ value: known, label: known }))} />
                    </>
                )}
            </div>
            <div className="field">
                <label htmlFor="new-project-entry-copy">{t('Copy settings from')}</label>
                <Select id="new-project-entry-copy" aria-label={t('Copy settings from')} value={copyFrom} onChange={setCopyFrom}
                    options={[...names.map(existing => ({ value: existing, label: existing })), { value: EMPTY, label: t('<Empty>') }]} />
            </div>
            <label className="check">
                <input type="checkbox" checked={createSolution} onChange={e => setCreateSolution(e.target.checked)} />
                {part === 'configuration' ? t('Create new solution configurations') : t('Create new solution platforms')}
            </label>
            <div className="buttons">
                <button className="action primary" disabled={!name.trim()} onClick={submit}>{t('OK')}</button>
                <button className="action" onClick={onClose}>{t('Cancel')}</button>
            </div>
        </section>
    );
};

interface EditProps {
    part: Part;
    project: ConfigurationManagerProject;
    post(request: ConfigurationManagerRequest): void;
    onClose(): void;
}

/** Visual Studio's Edit Project Configurations / Edit Project Platforms, from a project's <Edit...> in the grid: rename and remove */
export const EditProjectEntries: React.FC<EditProps> = ({ part, project, post, onClose }) => {
    const names = part === 'configuration' ? project.configurations : project.platforms;
    const [renaming, setRenaming] = useState<string>();
    const [draft, setDraft] = useState('');
    const shown = useShown();
    const title = part === 'configuration' ? t('Edit Project Configurations: {0}', project.name) : t('Edit Project Platforms: {0}', project.name);

    const commitRename = (from: string) => {
        const to = draft.trim();
        setRenaming(undefined);
        if (to && to !== from) {
            post(part === 'configuration'
                ? { type: 'renameProjectConfiguration', project: project.path, from, to }
                : { type: 'renameProjectPlatform', project: project.path, from, to });
        }
    };

    return (
        <section ref={shown} className="dialog" role="dialog" aria-label={title} onKeyDown={e => { if (e.key === 'Escape' && !renaming) { e.stopPropagation(); onClose(); } }}>
            <h2>{title}</h2>
            <ul className="names">
                {names.map(name => (
                    <li key={name}>
                        {renaming === name ? (
                            <input type="text" aria-label={t('New name for {0}', name)} value={draft} autoFocus
                                onChange={e => setDraft(e.target.value)}
                                onBlur={() => setRenaming(undefined)}
                                onKeyDown={e => {
                                    if (e.key === 'Enter') {
                                        commitRename(name);
                                    } else if (e.key === 'Escape') {
                                        e.stopPropagation();
                                        setRenaming(undefined);
                                    }
                                }} />
                        ) : <span className="name">{name}</span>}
                        <button className="action" aria-label={t('Rename {0}', name)} onClick={() => { setDraft(name); setRenaming(name); }}>{t('Rename')}</button>
                        <button className="action" aria-label={t('Remove {0}', name)} disabled={names.length <= 1}
                            onClick={() => post(part === 'configuration'
                                ? { type: 'removeProjectConfiguration', project: project.path, name }
                                : { type: 'removeProjectPlatform', project: project.path, name })}>{t('Remove')}</button>
                    </li>
                ))}
            </ul>
            <div className="buttons">
                <button className="action" onClick={onClose}>{t('Close')}</button>
            </div>
        </section>
    );
};
