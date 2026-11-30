import React, { useEffect, useRef, useState } from 'react';
import type { EditableProfileFields, LaunchProfileEntry, ProjectPropertiesRequest } from '../../types/projectProperties';
import { t } from '../shared/i18n';
import { useDraft } from './useDraft';

interface Props {
    readonly profiles: readonly LaunchProfileEntry[];
    /** A message key, `{0}` filled by `profilesErrorArgs` */
    readonly profilesError?: string;
    readonly profilesErrorArgs?: readonly string[];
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
    /** What the field started with: leaving it with this (or nothing) cancels */
    readonly initial: string;
    readonly problem?: string;
}

/** A name sent to the extension: selected once the profile list has it, forgotten when the request is refused */
interface Awaited {
    readonly wanted: string;
    /** The tag of the answer: `profile:<old name>`, for add `profile:<wanted name>` */
    readonly tag: string;
}

type TextField = 'executablePath' | 'commandLineArgs' | 'workingDirectory' | 'applicationUrl' | 'launchUrl';

const PROFILE_TAG = 'profile:';

/** launchSettings.json next to the project: Properties/launchSettings.json */
function launchSettingsPath(projectPath: string): string {
    const separator = projectPath.includes('\\') && !projectPath.includes('/') ? '\\' : '/';
    return `${projectPath.replace(/[^\\/]*$/, '')}Properties${separator}launchSettings.json`;
}

/** `KEY=value` lines (the value may contain =); a line without = is an empty value, empty lines and lines without a key are dropped */
function parseEnvironment(text: string): Record<string, string> {
    const variables: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
        const index = line.indexOf('=');
        const key = (index < 0 ? line : line.slice(0, index)).trim();
        if (key) {
            variables[key] = index < 0 ? '' : line.slice(index + 1).trim();
        }
    }
    return variables;
}

const formatEnvironment = (variables: Readonly<Record<string, string>>) =>
    Object.entries(variables).map(([key, value]) => `${key}=${value}`).join('\n');

/** A text field of the profile: written on blur or Enter when it changed, Escape puts the value back */
const ProfileText: React.FC<{ id: string; label: string; value: string; placeholder?: string; multiline?: boolean; refusal?: string; onCommit(value: string): void }> =
    ({ id, label, value, placeholder, multiline, refusal, onCommit }) => {
        const draft = useDraft(value, onCommit, multiline, refusal);
        const common = { id, placeholder, spellCheck: false, ...draft };
        return (
            <div className="pp-field">
                <div className="pp-label"><label htmlFor={id}>{label}</label></div>
                <div className="pp-body">
                    <div className="pp-control">
                        {multiline
                            ? <textarea {...common} rows={Math.max(3, draft.value.split('\n').length + 1)} />
                            : <input type="text" {...common} />}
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
const ProfileDetails: React.FC<{ profile: LaunchProfileEntry; fields: EditableProfileFields; refusal?: string; write(fields: EditableProfileFields): void }> = ({ profile, fields, refusal, write }) => {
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
        <ProfileText id={`profile-${field}`} label={label} value={fields[field] ?? ''} placeholder={placeholder} refusal={refusal} onCommit={value => setText(field, value)} />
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
            <ProfileText id="profile-environment" label={t('Environment variables')} multiline refusal={refusal} placeholder="ASPNETCORE_ENVIRONMENT=Development"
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
export const ProfilesPage: React.FC<Props> = ({ profiles, profilesError, profilesErrorArgs, projectPath, results, post }) => {
    const [selected, setSelected] = useState<string>();
    const [awaited, setAwaited] = useState<Awaited>();
    const [edit, setEdit] = useState<NameEdit>();
    const [confirming, setConfirming] = useState(false);
    // Edits sent but not yet answered by a new state: the next edit builds on them, not on the stale state
    const [pending, setPending] = useState<{ name: string; fields: EditableProfileFields }>();
    const list = useRef<HTMLUListElement>(null);
    // The delete question was answered: the list takes the focus once the question is gone
    const refocus = useRef(false);

    const arrived = awaited && profiles.some(profile => profile.name === awaited.wanted) ? awaited.wanted : undefined;
    const current = profiles.find(profile => profile.name === (arrived ?? selected)) ?? profiles[0];
    const others = Object.entries(results)
        .filter(([tag]) => tag.startsWith(PROFILE_TAG) && !profiles.some(profile => PROFILE_TAG + profile.name === tag))
        .map(([, message]) => message);

    useEffect(() => setPending(undefined), [profiles]);
    // A refused edit was not written: the fields show the file's values again
    const pendingRefusal = pending ? results[PROFILE_TAG + pending.name] : undefined;
    useEffect(() => {
        if (pendingRefusal !== undefined) {
            setPending(undefined);
        }
    }, [pendingRefusal]);
    useEffect(() => {
        if (arrived) {
            setSelected(arrived);
            setAwaited(undefined);
        }
    }, [arrived]);
    // A refused request: the selection stays where it was
    const refused = awaited && results[awaited.tag] !== undefined;
    useEffect(() => {
        if (refused) {
            setAwaited(undefined);
        }
    }, [refused]);

    useEffect(() => {
        if (!confirming && refocus.current) {
            refocus.current = false;
            const element = list.current;
            (element?.querySelector<HTMLElement>('[aria-selected=true]') ?? element)?.focus();
        }
    }, [confirming]);
    const startEdit = (mode: NameEdit['mode']) => {
        setConfirming(false);
        const name = mode === 'rename' ? current?.name ?? '' : mode === 'duplicate' ? t('{0} (copy)', current?.name ?? '') : '';
        setEdit({ mode, of: mode === 'add' ? undefined : current?.name, name, initial: name });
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
        if (nameEdit.mode === 'add') {
            setAwaited({ wanted, tag: PROFILE_TAG + wanted });
            post({ type: 'addProfile', name: wanted });
        } else if (nameEdit.of !== undefined && !(nameEdit.mode === 'rename' && wanted === nameEdit.of)) {
            setAwaited({ wanted, tag: PROFILE_TAG + nameEdit.of });
            post(nameEdit.mode === 'rename'
                ? { type: 'renameProfile', name: nameEdit.of, newName: wanted }
                : { type: 'duplicateProfile', name: nameEdit.of, newName: wanted });
        }
    };
    const write = (profile: LaunchProfileEntry, fields: EditableProfileFields) => {
        setPending({ name: profile.name, fields });
        post({ type: 'setProfileFields', name: profile.name, fields });
    };
    const answerDelete = (remove: boolean) => {
        setConfirming(false);
        if (remove && current) {
            setSelected(undefined);
            post({ type: 'deleteProfile', name: current.name });
        }
        refocus.current = true;
    };
    const onListKey = (e: React.KeyboardEvent) => {
        const index = current ? profiles.indexOf(current) : -1;
        const next = e.key === 'ArrowDown' ? index + 1 : e.key === 'ArrowUp' ? index - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? profiles.length - 1 : undefined;
        if (next === undefined) {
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
            {profilesError && <div className="error" role="alert">{t(profilesError, ...(profilesErrorArgs ?? []))}</div>}
            {others.map(message => <div key={message} className="error" role="alert">{message}</div>)}
            {confirming && current ? (
                <div className="toolbar pp-confirm" role="group" aria-label={t('Delete profile {0}?', current.name)}
                    onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); answerDelete(false); } }}>
                    <span>{t('Delete profile {0}?', current.name)}</span>
                    <button type="button" className="action primary" onClick={() => answerDelete(true)}>{t('Delete')}</button>
                    <button type="button" className="action" autoFocus onClick={() => answerDelete(false)}>{t('Cancel')}</button>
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
            {edit && (
                <div className="pp-name-edit">
                    <input type="text" aria-label={t('Profile name')} autoFocus value={edit.name} spellCheck={false}
                        aria-invalid={!!edit.problem} aria-describedby="profile-name-hint"
                        onChange={e => setEdit({ ...edit, name: e.target.value, problem: undefined })}
                        onBlur={() => { if (!edit.name.trim() || edit.name === edit.initial) { setEdit(undefined); } }}
                        onKeyDown={e => {
                            if (e.key === 'Enter') {
                                submit(edit);
                            } else if (e.key === 'Escape') {
                                e.stopPropagation();
                                setEdit(undefined);
                            }
                        }} />
                    <div id="profile-name-hint" className="pp-hint" role={edit.problem ? 'status' : undefined}>
                        {edit.problem ?? t('Enter to save, Escape to cancel')}
                    </div>
                </div>
            )}
            {profiles.length === 0 && !profilesError && !edit && (
                <div className="empty">{t('This project has no launch profiles. A new profile creates Properties/launchSettings.json.')}</div>
            )}
            <div className="pp-profiles">
                <ul ref={list} className="pp-profile-list" role="listbox" aria-label={t('Launch profiles')} tabIndex={-1} onKeyDown={onListKey}>
                    {profiles.map(profile => {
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
                </ul>
                {current && (
                    <ProfileDetails key={current.name} profile={current}
                        fields={pending?.name === current.name ? pending.fields : current.fields}
                        refusal={results[PROFILE_TAG + current.name]} write={fields => write(current, fields)} />
                )}
            </div>
        </div>
    );
};
