import React, { useState } from 'react';
import { ConfigurationManagerProject, ConfigurationManagerRequest, ConfigurationManagerState } from '../../types/configurationManager';
import { Select } from '../shared/Select';
import { t } from '../shared/i18n';
import { EditProjectEntries, NewProjectEntry } from './ProjectEntryDialogs';

type Mapping = ConfigurationManagerState['mappings'][string];

interface Props {
    state: ConfigurationManagerState;
    post(request: ConfigurationManagerRequest): void;
}

/** The values of the dropdowns' last two entries, which open Visual Studio's dialogs instead of choosing (no name has a control character) */
const NEW = '\u0001new';
const EDIT = '\u0001edit';

/**
 * The project's own names, plus the mapped one when the project file does not declare it (never rewritten silently),
 * then <New...> and <Edit...> as in Visual Studio
 */
const optionsFor = (names: string[], mapped: string) => [
    ...(names.includes(mapped) ? names : [mapped, ...names]).map(name => ({ value: name, label: name })),
    { value: NEW, label: t('<New...>') },
    { value: EDIT, label: t('<Edit...>') },
];

type Part = 'configuration' | 'platform';

/** Which configuration, platform and Build setting each project uses for the active solution configuration and platform */
export const ProjectGrid: React.FC<Props> = ({ state, post }) => {
    const { activeConfiguration, activePlatform } = state;
    const resolve = (project: ConfigurationManagerProject): Mapping =>
        state.mappings[`${project.path}|${activeConfiguration}|${activePlatform}`]
        ?? { configuration: activeConfiguration, platform: activePlatform, build: true };
    const change = (project: ConfigurationManagerProject, mapping: Mapping) =>
        post({ type: 'setMapping', project: project.path, configuration: activeConfiguration, platform: activePlatform, mapping });
    // The dialog follows the project in each new state (a rename there changes its names)
    const [dialog, setDialog] = useState<{ kind: 'new' | 'edit'; part: Part; project: string }>();
    const choose = (project: ConfigurationManagerProject, part: Part, value: string) => {
        if (value === NEW || value === EDIT) {
            setDialog({ kind: value === NEW ? 'new' : 'edit', part, project: project.path });
        } else {
            change(project, { ...resolve(project), [part]: value });
        }
    };
    const dialogProject = dialog && state.projects.find(project => project.path === dialog.project);

    return (
        <>
            <table className="grid">
                <thead>
                    <tr><th>{t('Project')}</th><th>{t('Configuration')}</th><th>{t('Platform')}</th><th>{t('Build')}</th></tr>
                </thead>
                <tbody>
                    {state.projects.map(project => {
                        const mapping = resolve(project);
                        return (
                            <tr key={project.path}>
                                <td title={project.path}>{project.name}</td>
                                <td><Select aria-label={t('{0} configuration', project.name)} value={mapping.configuration}
                                    options={optionsFor(project.configurations, mapping.configuration)}
                                    onChange={configuration => choose(project, 'configuration', configuration)} /></td>
                                <td><Select aria-label={t('{0} platform', project.name)} value={mapping.platform}
                                    options={optionsFor(project.platforms, mapping.platform)}
                                    onChange={platform => choose(project, 'platform', platform)} /></td>
                                <td><input type="checkbox" aria-label={t('{0} build', project.name)} checked={mapping.build}
                                    onChange={e => change(project, { ...mapping, build: e.target.checked })} /></td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
            {dialog && dialogProject && (dialog.kind === 'new'
                ? <NewProjectEntry key={`${dialog.part}|${dialog.project}`} part={dialog.part} project={dialogProject} current={resolve(dialogProject)[dialog.part]}
                    configuration={activeConfiguration} platform={activePlatform} post={post} onClose={() => setDialog(undefined)} />
                : <EditProjectEntries key={`${dialog.part}|${dialog.project}`} part={dialog.part} project={dialogProject} post={post} onClose={() => setDialog(undefined)} />)}
        </>
    );
};
