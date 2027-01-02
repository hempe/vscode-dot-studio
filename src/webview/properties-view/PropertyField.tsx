import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PropertyOrigin, PropertyStatus, ProjectPropertiesRequest } from '../../types/projectProperties';
import { FRAMEWORKS_TAG, type PropertyDefinition } from '../../services/project/properties/propertyCatalog';
import { Select } from '../shared/Select';
import { t } from '../shared/i18n';
import { useDraft } from '../shared/useDraft';
import { Rich } from '../shared/Rich';

interface Props {
    readonly definition: PropertyDefinition;
    readonly status: PropertyStatus;
    readonly projectPath: string;
    /** A refused write of this property, translated */
    readonly error?: string;
    /** The project file line (0-based) the refusal points at */
    readonly errorLine?: number;
    post(request: ProjectPropertiesRequest): void;
}

const badges = (): Record<PropertyOrigin, string> => ({
    declared: t('Set here'),
    inherited: t('Inherited'),
    default: t('Default'),
    conditioned: t('Conditional'),
    unknown: t('Not verified'),
    overridden: t('Overridden'),
});

export const fileName = (file: string) => file.split(/[\\/]/).pop() ?? file;

/**
 * One property: label and MSBuild name on the left, the field with its origin, actions and notes on the right.
 * A declared or default value is written with setProperty; an inherited or not verified one only through
 * Override here / Edit anyway, which write overrideProperty (the extension refuses that over a declaration).
 */
export const PropertyField: React.FC<Props> = ({ definition, status, projectPath, error, errorLine, post }) => {
    const [unlocked, setUnlocked] = useState(false);
    const label = t(definition.label);
    const id = `property-${definition.tag}`;
    const writable = status.editable || unlocked;

    // A fresh status supersedes Edit anyway: the field became editable, or the reason it was locked still stands
    useEffect(() => setUnlocked(was => was && !status.editable && status.canOverride), [status.editable, status.canOverride]);

    // A value committed while the field is locked because MSBuild evaluates again (Not verified): written once its answer
    // makes the field editable, dropped when the answer locks it for another reason (#119)
    const held = useRef<string | undefined>(undefined);
    const write = (value: string) => {
        if (status.editable) {
            post({ type: 'setProperty', tag: definition.tag, value });
        } else if (unlocked) {
            post({ type: 'overrideProperty', tag: definition.tag, value });
        } else if (status.origin === 'unknown') {
            held.current = value;
        }
    };
    useEffect(() => {
        if (held.current === undefined || status.origin === 'unknown') {
            return;
        }
        const value = held.current;
        held.current = undefined;
        if (status.editable && value !== status.value) {
            post({ type: 'setProperty', tag: definition.tag, value });
        }
    }, [status.origin, status.editable, status.value, definition.tag, post]);
    // A choice compares with the value shown; a text field with the value it last sent (useDraft, #104)
    const commit = (value: string) => {
        if (value !== status.value) {
            write(value);
        }
    };
    const text = useDraft(status.value, write, false, error, draft => draft.trim());
    // Edit anyway: the control takes the focus once it is enabled
    useEffect(() => {
        if (unlocked) {
            document.getElementById(id)?.focus();
        }
    }, [unlocked, id]);
    // A fresh status can take away the focused button (Edit anyway once MSBuild answers, Override here once written): the focus
    // goes to the field's control, or its first remaining button while the control is disabled, not to the page (also for the
    // Show in project file of a refusal that a later write cleared)
    const controls = useRef<HTMLDivElement>(null);
    const focusedButton = useRef<HTMLElement | null>(null);
    useLayoutEffect(() => {
        const gone = focusedButton.current;
        if (!gone || gone.isConnected) {
            return;
        }
        focusedButton.current = null;
        if (document.activeElement && document.activeElement !== document.body) {
            return;
        }
        const control = document.getElementById(id) as (HTMLElement & { disabled?: boolean }) | null;
        const target = control && !control.disabled ? control : controls.current?.querySelector<HTMLElement>('button:not(:disabled)');
        target?.focus();
    });
    const onFocus = (event: React.FocusEvent) => {
        focusedButton.current = event.target instanceof HTMLButtonElement && event.target.id !== id ? event.target : null;
    };
    const open = (file: string, line?: number) => post(line === undefined ? { type: 'openFile', file } : { type: 'openFile', file, line });

    let control: React.ReactNode;
    if (definition.editor === 'boolean') {
        control = (
            <input id={id} type="checkbox" checked={status.value.trim().toLowerCase() === 'true'} disabled={!writable}
                onChange={e => commit(e.target.checked ? 'true' : 'false')} />
        );
    } else if (definition.editor === 'enum') {
        const values = definition.values ?? [];
        // Not set: the default the SDK applies, as Visual Studio shows it (RunPostBuildEvent: On successful build)
        const shown = status.value === '' && status.origin === 'default' && definition.sdkDefault !== undefined ? definition.sdkDefault : status.value;
        const known = values.find(value => value.toLowerCase() === shown.toLowerCase());
        const labelOf = (value: string) => definition.valueLabels?.[value] !== undefined ? t(definition.valueLabels[value]) : value;
        const options = [
            ...(known === undefined ? [{ value: status.value, label: status.value === '' ? t('(not set)') : status.value }] : []),
            ...values.map(value => ({ value, label: labelOf(value) })),
        ];
        control = (
            <div className="pp-select">
                <Select id={id} aria-label={label} value={known ?? status.value} options={options} disabled={!writable} onChange={commit} />
            </div>
        );
    } else {
        control = (
            <input id={id} type="text" readOnly={!writable} spellCheck={false}
                placeholder={definition.placeholder ? t('Default: {0}', t(definition.placeholder)) : undefined}
                {...text} />
        );
    }

    const note = status.note ? t(status.note, ...(status.noteArgs ?? []))
        : status.overriddenBy ? t('Set after the project file by {0}; a value here would have no effect.', fileName(status.overriddenBy.file))
            : undefined;
    const source = status.inheritedFrom ?? status.overriddenBy;

    return (
        <div className={`pp-field origin-${status.origin}`}>
            <div className="pp-label">
                <label htmlFor={id}>{label}</label>
                <span className="pp-tag">{definition.tag}</span>
            </div>
            <div className="pp-body" ref={controls} onFocus={onFocus}>
                <div className="pp-control">
                    {control}
                    <span className={`pp-badge origin-${status.origin}`}>{badges()[status.origin]}</span>
                    {status.origin === 'declared' && definition.tag !== FRAMEWORKS_TAG && (
                        <button type="button" className="action" aria-label={t('Clear {0}', label)}
                            title={t('Remove the declaration from the project file: the value comes from the imports or the SDK again')}
                            onClick={() => post({ type: 'clearProperty', tag: definition.tag })}>{t('Clear')}</button>
                    )}
                    {status.origin === 'inherited' && status.canOverride && !status.editable && (
                        <button type="button" className="action" title={t('Declare this value in the project file, then edit it here')}
                            onClick={() => post({ type: 'overrideProperty', tag: definition.tag, value: status.value })}>{t('Override here')}</button>
                    )}
                    {status.origin === 'unknown' && status.canOverride && !writable && (
                        <button type="button" className="action" title={t('Declare a value in the project file without waiting for MSBuild')}
                            onClick={() => setUnlocked(true)}>{t('Edit anyway')}</button>
                    )}
                    {status.origin === 'conditioned' && status.declaredLine !== undefined && (
                        <button type="button" className="link" aria-label={t('Show {0} in project file', label)}
                            onClick={() => open(projectPath, status.declaredLine)}>{t('Show in project file')}</button>
                    )}
                    {source && (
                        <button type="button" className="link" title={source.file} onClick={() => open(source.file, source.line)}>{fileName(source.file)}</button>
                    )}
                </div>
                {definition.editor === 'frameworks' && <div className="pp-hint">{t('Separate several with ;')}</div>}
                {definition.description && <div className="pp-description"><Rich text={t(definition.description)} /></div>}
                {note && <div className="pp-note"><Rich text={note} /></div>}
                {status.conditions && status.conditions.length > 0 && (
                    <div className="pp-note">{t('Condition: {0}', status.conditions.join(', '))}</div>
                )}
                {status.evaluated !== undefined && status.evaluated !== status.value && status.origin === 'declared' && (
                    <div className="pp-hint">{t('Evaluates to {0}', status.evaluated)}</div>
                )}
                {error && (
                    <div className="error" role="alert">
                        {error}
                        {errorLine !== undefined && (
                            <>{' '}<button type="button" className="link" aria-label={t('Show the line in the project file')}
                                onClick={() => open(projectPath, errorLine)}>{t('Show in project file')}</button></>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};
