import React, { useEffect, useState } from 'react';
import type { EditableProfileFields, LaunchProfileEntry, ProjectPropertiesRequest } from '../../types/projectProperties';
import { t } from '../shared/i18n';

interface Props {
    readonly profiles: readonly LaunchProfileEntry[];
    readonly profilesError?: string;
    readonly projectPath: string;
    /** Refused writes by tag (`profile:<name>` here), translated */
    readonly results: Readonly<Record<string, string>>;
    post(request: ProjectPropertiesRequest): void;
}

/** A profile name typed in the page: a new profile, a rename or a duplicate */
interface NameEdit {
    readonly mode: 'add' | 'rename' | 'duplicate';
    /** The profile renamed or duplicated */
    readonly of?: string;
    readonly name: string;
    readonly problem?: string;
}

type TextField = 'executablePath' | 'commandLineArgs' | 'workingDirectory' | 'applicationUrl' | 'launchUrl';

const PROFILE_TAG = 'profile:';

/** launchSettings.json next to the project: Properties/launchSettings.json */
function launchSettingsPath(projectPath: string): string {
    const separator = projectPath.includes('\\') && !projectPath.includes('/') ? '\\' : '/';
    return `${projectPath.replace(/[^\\/]*$/, '')}Properties${separator}launchSettings.json`;
}

/** `KEY=value` lines; empty lines and lines without a key are dropped */
function parseEnvironment(text: string): Record<string, string> {
    const variables: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
        const index = line.indexOf('=');
        const key = index > 0 ? line.slice(0, index).trim() : '';
        if (key) {
            variables[key] = line.slice(index + 1).trim();
        }
    }
    return variables;
}

const formatEnvironment = (variables: Readonly<Record<string, string>>) =>
    Object.entries(variables).map(([key, value]) => `${key}=${value}`).join('\n');

/** A text field of the profile: written on blur or Enter when it changed, Escape puts the value back */
const ProfileText: React.FC<{ id: string; label: string; value: string; placeholder?: string; multiline?: boolean; onCommit(value: string): void }> =
    ({ id, label, value, placeholder, multiline, onCommit }) => {
        const [draft, setDraft] = useState(value);
        useEffect(() => setDraft(value), [value]);
        const commit = () => { if (draft !== value) { onCommit(draft); } };
        const common = {
            id, value: draft, placeholder, spellCheck: false,
            onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(e.target.value),
            onBlur: commit,
        };
        return (
            <div className="pp-field">
                <div className="pp-label"><label htmlFor={id}>{label}</label></div>
                <div className="pp-body">
                    <div className="pp-control">
                        {multiline
                            ? <textarea {...common} rows={Math.max(3, draft.split('\n').length + 1)}
                                onKeyDown={e => { if (e.key === 'Escape') { setDraft(value); } }} />
                            : <input type="text" {...common}
                                onKeyDown={e => { if (e.key === 'Enter') { commit(); } else if (e.key === 'Escape') { setDraft(value); } }} />}
                    </div>
                    {multiline && <div className="pp-hint">{t('One KEY=value per line.')}</div>}
                </div>
            </div>
        );
    };

const ProfileCheck: React.FC<{ id: string; label: string; checked: boolean; onChange(checked: boolean): void }> = ({ id, label, checked, onChange }) => (
    <div className="pp-field">
        <div className="pp-label"><label htmlFor={id}>{label}</label></div>
        <div className="pp-body"><div className="pp-control">
            <input id={id} type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
        </div></div>
    </div>
);

/** The fields of one profile, like Visual Studio's launch profiles dialog */
const ProfileDetails: React.FC<{ profile: LaunchProfileEntry; post(request: ProjectPropertiesRequest): void }> = ({ profile, post }) => {
    const { fields } = profile;
    const write = (next: EditableProfileFields) => post({ type: 'setProfileFields', name: profile.name, fields: next });
    const setText = (field: TextField, value: string) => {
        const next: EditableProfileFields = { ...fields };
        if (value.trim() === '') {
            delete next[field];
        } else {
            next[field] = value;
        }
        write(next);
    };
    const text = (field: TextField, label: string, placeholder?: string) => (
        <ProfileText id={`profile-${field}`} label={label} value={fields[field] ?? ''} placeholder={placeholder} onCommit={value => setText(field, value)} />
    );
    const executable = fields.commandName.toLowerCase() === 'executable';

    return (
        <section className="pp-profile" aria-labelledby="profile-heading">
            <h3 id="profile-heading">{profile.name}</h3>
            <div className="pp-description">{t('Launch: {0}', fields.commandName)}</div>
            {!profile.runnable && <div className="pp-note">{t('F5 cannot start this profile')}</div>}
            {executable && text('executablePath', t('Executable'))}
            {text('commandLineArgs', t('Command line arguments'))}
            {text('workingDirectory', t('Working directory'), t('Default: {0}', t('the project directory')))}
            <ProfileCheck id="profile-launchBrowser" label={t('Launch browser')} checked={fields.launchBrowser}
                onChange={launchBrowser => write({ ...fields, launchBrowser })} />
            {text('launchUrl', t('Launch URL'))}
            {text('applicationUrl', t('App URL'), 'https://localhost:7001;http://localhost:5001')}
            <ProfileText id="profile-environment" label={t('Environment variables')} multiline placeholder="ASPNETCORE_ENVIRONMENT=Development"
                value={formatEnvironment(fields.environmentVariables)}
                onCommit={value => {
                    const environmentVariables = parseEnvironment(value);
                    if (formatEnvironment(environmentVariables) !== formatEnvironment(fields.environmentVariables)) {
                        write({ ...fields, environmentVariables });
                    }
                }} />
            <ProfileCheck id="profile-dotnetRunMessages" label={t('Show dotnet run messages')} checked={fields.dotnetRunMessages}
                onChange={dotnetRunMessages => write({ ...fields, dotnetRunMessages })} />
        </section>
    );
};

/**
 * The Debug page: the launch profiles of Properties/launchSettings.json in a list, the selected one's fields beside
 * it. New, rename and duplicate take the name in the list, delete asks in the page; nothing opens a VS Code dialog.
 */
export const ProfilesPage: React.FC<Props> = ({ profiles, profilesError, projectPath, results, post }) => {
    const [selected, setSelected] = useState<string>();
    const [edit, setEdit] = useState<NameEdit>();
    const [confirming, setConfirming] = useState(false);
    const current = profiles.find(profile => profile.name === selected) ?? profiles[0];
    const others = Object.entries(results)
        .filter(([tag]) => tag.startsWith(PROFILE_TAG) && !profiles.some(profile => PROFILE_TAG + profile.name === tag))
        .map(([, message]) => message);

    const startEdit = (mode: NameEdit['mode']) => {
        setConfirming(false);
        setEdit({ mode, of: mode === 'add' ? undefined : current?.name, name: mode === 'rename' ? current?.name ?? '' : mode === 'duplicate' ? t('{0} (copy)', current?.name ?? '') : '' });
    };
    const submit = (nameEdit: NameEdit) => {
        const wanted = nameEdit.name.trim();
        const clash = profiles.some(profile => profile.name.toLowerCase() === wanted.toLowerCase() && !(nameEdit.mode === 'rename' && profile.name === nameEdit.of));
        const problem = !wanted ? t('Enter a profile name.') : clash ? t('A profile named {0} already exists.', wanted) : undefined;
        if (problem) {
            setEdit({ ...nameEdit, problem });
            return;
        }
        setEdit(undefined);
        setSelected(wanted);
        if (nameEdit.mode === 'add') {
            post({ type: 'addProfile', name: wanted });
        } else if (nameEdit.mode === 'rename' && nameEdit.of !== undefined) {
            if (wanted !== nameEdit.of) {
                post({ type: 'renameProfile', name: nameEdit.of, newName: wanted });
            }
        } else if (nameEdit.of !== undefined) {
            post({ type: 'duplicateProfile', name: nameEdit.of, newName: wanted });
        }
    };
    const nameField = (nameEdit: NameEdit) => (
        <li key="name-edit" role="none" className="pp-name-edit">
            <input type="text" aria-label={t('Profile name')} autoFocus value={nameEdit.name} spellCheck={false}
                onChange={e => setEdit({ ...nameEdit, name: e.target.value, problem: undefined })}
                onKeyDown={e => {
                    if (e.key === 'Enter') {
                        submit(nameEdit);
                    } else if (e.key === 'Escape') {
                        e.stopPropagation();
                        setEdit(undefined);
                    }
                }} />
            <div className="pp-hint">{nameEdit.problem ?? t('Enter to save, Escape to cancel')}</div>
        </li>
    );
    const onListKey = (e: React.KeyboardEvent) => {
        const index = current ? profiles.indexOf(current) : -1;
        const next = e.key === 'ArrowDown' ? index + 1 : e.key === 'ArrowUp' ? index - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? profiles.length - 1 : undefined;
        if (next === undefined || edit) {
            return;
        }
        e.preventDefault();
        const profile = profiles[Math.max(0, Math.min(profiles.length - 1, next))];
        if (profile) {
            setSelected(profile.name);
            setConfirming(false);
            const options = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-profile]')];
            options.find(option => option.dataset.profile === profile.name)?.focus();
        }
    };

    return (
        <div className="pp-profiles-page">
            {profilesError && <div className="error" role="alert">{t('launchSettings.json cannot be read: {0}', profilesError)}</div>}
            {others.map(message => <div key={message} className="error" role="alert">{message}</div>)}
            {confirming && current ? (
                <div className="toolbar pp-confirm" role="group" aria-label={t('Delete profile {0}?', current.name)}>
                    <span>{t('Delete profile {0}?', current.name)}</span>
                    <button type="button" className="action primary" onClick={() => { setConfirming(false); setSelected(undefined); post({ type: 'deleteProfile', name: current.name }); }}>{t('Delete')}</button>
                    <button type="button" className="action" autoFocus onClick={() => setConfirming(false)}>{t('Cancel')}</button>
                </div>
            ) : (
                <div className="toolbar">
                    <button type="button" className="action" onClick={() => startEdit('add')}>{t('New profile')}</button>
                    <button type="button" className="action" disabled={!current} onClick={() => startEdit('rename')}>{t('Rename')}</button>
                    <button type="button" className="action" disabled={!current} onClick={() => startEdit('duplicate')}>{t('Duplicate')}</button>
                    <button type="button" className="action" disabled={!current} onClick={() => { setEdit(undefined); setConfirming(true); }}>{t('Delete')}</button>
                    {(profiles.length > 0 || profilesError) && (
                        <button type="button" className="link" onClick={() => post({ type: 'openFile', file: launchSettingsPath(projectPath) })}>{t('Open launchSettings.json')}</button>
                    )}
                </div>
            )}
            {profiles.length === 0 && !profilesError && !edit && (
                <div className="empty">{t('This project has no launch profiles. A new profile creates Properties/launchSettings.json.')}</div>
            )}
            <div className="pp-profiles">
                <ul className="pp-profile-list" role="listbox" aria-label={t('Launch profiles')} onKeyDown={onListKey}>
                    {profiles.map(profile => {
                        if (edit?.mode === 'rename' && edit.of === profile.name) {
                            return nameField(edit);
                        }
                        const isSelected = profile === current;
                        const error = results[PROFILE_TAG + profile.name];
                        return (
                            <li key={profile.name} role="option" aria-selected={isSelected} tabIndex={isSelected ? 0 : -1} data-profile={profile.name}
                                onClick={() => { setSelected(profile.name); setConfirming(false); }}>
                                <span className="pp-profile-name">{profile.name}</span>
                                {!profile.runnable && <span className="pp-hint"> {t('F5 cannot start this profile')}</span>}
                                {error && <div className="error">{error}</div>}
                            </li>
                        );
                    })}
                    {edit && edit.mode !== 'rename' && nameField(edit)}
                </ul>
                {current && <ProfileDetails key={current.name} profile={current} post={post} />}
            </div>
        </div>
    );
};
