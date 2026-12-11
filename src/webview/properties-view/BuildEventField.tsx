import React from 'react';
import type { BuildEventKind, BuildEventStatus, ProjectPropertiesRequest } from '../../types/projectProperties';
import { t } from '../shared/i18n';
import { Rich } from './PropertyField';
import { useDraft } from './useDraft';

interface Props {
    readonly event: BuildEventKind;
    readonly status: BuildEventStatus;
    readonly projectPath: string;
    /** A refused write of this event, translated */
    readonly error?: string;
    readonly errorLine?: number;
    post(request: ProjectPropertiesRequest): void;
}

function readOnlyNote(status: BuildEventStatus): string | undefined {
    switch (status.readOnly) {
        case 'conditioned':
            return t('The build event runs under a condition. Edit the project file.');
        case 'complex':
            return t('The build event is more than one command line in the project file. Edit the project file.');
        case 'both':
            return t('The project runs this build event twice, from a target and from a property. Edit the project file.');
        case 'cdata':
            return t('The value is in a CDATA section. Edit the project file.');
        default:
            return undefined;
    }
}

/**
 * Pre-build or post-build event, like Visual Studio's Build > Events: command lines in a multi-line field, written
 * when the field is left (Enter adds a line). Empty removes the event.
 */
export const BuildEventField: React.FC<Props> = ({ event, status, projectPath, error, errorLine, post }) => {
    const id = `build-event-${event}`;
    const label = event === 'pre' ? t('Pre-build event') : t('Post-build event');
    const editable = !status.readOnly;
    const text = useDraft(status.command, draft => {
        const command = draft.replace(/\s+$/, '').replace(/^\s*\n/, '');
        if (editable && command !== status.command) {
            post({ type: 'setBuildEvent', event, command });
        }
    }, true, error);
    const open = (line: number) => post({ type: 'openFile', file: projectPath, line });
    const shape = event === 'pre' ? { target: 'PreBuild', property: 'PreBuildEvent' } : { target: 'PostBuild', property: 'PostBuildEvent' };
    const note = readOnlyNote(status);
    const description = event === 'pre'
        ? t('Commands to run before the build starts, one per line. A command that fails (exit code other than 0) fails the build.')
        : t('Commands to run after the build, one per line. When to run the post-build event decides whether they also run when the build fails. A command that fails (exit code other than 0) fails the build.');

    return (
        <div className={`pp-field origin-${status.readOnly ? 'conditioned' : status.form === 'none' ? 'default' : 'declared'}`}>
            <div className="pp-label">
                <label htmlFor={id}>{label}</label>
                <span className="pp-tag">{status.form === 'property' ? shape.property : `Target ${shape.target}`}</span>
            </div>
            <div className="pp-body">
                <div className="pp-control">
                    <textarea id={id} rows={3} readOnly={!editable} spellCheck={false} {...text} />
                    {status.form !== 'none' && (
                        <span className={`pp-badge origin-${status.readOnly === 'conditioned' ? 'conditioned' : 'declared'}`}>
                            {status.readOnly === 'conditioned' ? t('Conditional') : t('Set here')}
                        </span>
                    )}
                    {status.readOnly && status.line !== undefined && (
                        <button type="button" className="link" aria-label={t('Show {0} in project file', label)}
                            onClick={() => open(status.line!)}>{t('Show in project file')}</button>
                    )}
                </div>
                <div className="pp-description"><Rich text={description} /></div>
                <div className="pp-description"><Rich text={t('MSBuild properties (macros) can be used: `$(ProjectDir)`, `$(ProjectPath)`, `$(SolutionDir)`, `$(Configuration)`, `$(TargetDir)`, `$(TargetPath)`, `$(TargetName)`, `$(OutDir)`.')} /></div>
                {note && <div className="pp-note">{note}</div>}
                {status.conditions && status.conditions.length > 0 && (
                    <div className="pp-note">{t('Condition: {0}', status.conditions.join(', '))}</div>
                )}
                {error && (
                    <div className="error" role="alert">
                        {error}
                        {errorLine !== undefined && (
                            <>{' '}<button type="button" className="link" aria-label={t('Show the line in the project file')}
                                onClick={() => open(errorLine)}>{t('Show in project file')}</button></>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};
