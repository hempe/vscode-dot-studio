import React, { useCallback, useEffect, useState } from 'react';
import { ITEM_TYPE_TAG, type FileMetadataStatus, type FilePropertiesMessage, type FilePropertiesRequest, type FilePropertiesState } from '../../types/fileProperties';
import { FILE_METADATA, isDefaultValue, type FileMetadataDefinition } from '../../services/project/items/fileMetadataCatalog';
import { Select } from '../shared/Select';
import { t } from '../shared/i18n';
import { CSS } from '../properties-view/styles';
import { Rich } from '../properties-view/PropertyField';
import { useDraft } from '../properties-view/useDraft';

export interface FilePropertiesApi {
    postMessage(message: FilePropertiesRequest): void;
}

const EXTRA_CSS = `
.fp-readonly { font-family: var(--vscode-editor-font-family); overflow-wrap: anywhere; user-select: text; }
`;

/** A refused write, translated, with the project file line it points at */
interface Refusal {
    readonly text: string;
    readonly line?: number;
}

interface FieldProps {
    readonly id: string;
    readonly label: string;
    readonly tag?: string;
    readonly description?: string;
    readonly badge?: React.ReactNode;
    readonly note?: React.ReactNode;
    readonly error?: Refusal;
    readonly projectPath: string;
    post(request: FilePropertiesRequest): void;
    readonly children: React.ReactNode;
}

/** One row as on the project Properties tab: label and MSBuild name left, the control and its notes right */
const Field: React.FC<FieldProps> = ({ id, label, tag, description, badge, note, error, projectPath, post, children }) => (
    <div className="pp-field">
        <div className="pp-label">
            <label htmlFor={id}>{label}</label>
            {tag && <span className="pp-tag">{tag}</span>}
        </div>
        <div className="pp-body">
            <div className="pp-control">
                {children}
                {badge}
            </div>
            {description && <div className="pp-description"><Rich text={description} /></div>}
            {note && <div className="pp-note">{note}</div>}
            {error && (
                <div className="error" role="alert">
                    {error.text}
                    {error.line !== undefined && (
                        <>{' '}<button type="button" className="link" aria-label={t('Show the line in the project file')}
                            onClick={() => post({ type: 'openFile', file: projectPath, line: error.line })}>{t('Show in project file')}</button></>
                    )}
                </div>
            )}
        </div>
    </div>
);

interface MetadataProps {
    readonly definition: FileMetadataDefinition;
    readonly status: FileMetadataStatus;
    readonly disabled: boolean;
    readonly error?: Refusal;
    readonly projectPath: string;
    post(request: FilePropertiesRequest): void;
}

const trim = (text: string) => text.trim();

const MetadataField: React.FC<MetadataProps> = ({ definition, status, disabled, error, projectPath, post }) => {
    const id = `metadata-${definition.name}`;
    const label = t(definition.label);
    const commit = (value: string) => {
        if (value === status.value || (isDefaultValue(definition, value) && isDefaultValue(definition, status.value))) {
            return;
        }
        post({ type: 'setMetadata', name: definition.name, value });
    };
    // The draft decides what changed: it compares with the value it last sent, not the one shown (#104)
    const text = useDraft(status.value, draft => post({ type: 'setMetadata', name: definition.name, value: draft }), false, error?.text, trim);
    let control: React.ReactNode;
    if (definition.editor === 'enum') {
        const values = definition.values ?? [];
        // Not set: the default (Do not copy)
        const shown = status.value === '' ? definition.defaultValue : status.value;
        const known = values.find(value => value.toLowerCase() === shown.toLowerCase());
        const labelOf = (value: string) => definition.valueLabels?.[value] !== undefined ? t(definition.valueLabels[value]) : value;
        const options = [
            ...(known === undefined ? [{ value: shown, label: labelOf(shown) }] : []),
            ...values.map(value => ({ value, label: labelOf(value) })),
        ];
        control = (
            <div className="pp-select">
                <Select id={id} aria-label={label} value={known ?? shown} options={options} disabled={disabled} onChange={commit} />
            </div>
        );
    } else {
        control = <input id={id} type="text" readOnly={disabled} spellCheck={false} {...text} />;
    }
    const badge = <span className={`pp-badge origin-${status.origin}`}>{status.origin === 'declared' ? t('Set here') : t('Default')}</span>;
    const note = status.conditioned ? (
        <>
            {t('Set under a condition in the project file: a value here applies in every configuration.')}{' '}
            {status.line !== undefined && (
                <button type="button" className="link" aria-label={t('Show {0} in project file', label)}
                    onClick={() => post({ type: 'openFile', file: projectPath, line: status.line })}>{t('Show in project file')}</button>
            )}
        </>
    ) : undefined;
    return (
        <Field id={id} label={label} tag={definition.name} description={t(definition.description)} badge={badge} note={note}
            error={error} projectPath={projectPath} post={post}>
            {control}
        </Field>
    );
};

const emptyStatus = (name: string): FileMetadataStatus => ({ name, value: '', origin: 'default' });

/** Visual Studio's Properties window for a file of a project */
export const App: React.FC<{ api: FilePropertiesApi }> = ({ api }) => {
    const [state, setState] = useState<FilePropertiesState>();
    const [results, setResults] = useState<Record<string, Refusal>>({});

    useEffect(() => {
        const onMessage = (event: MessageEvent<FilePropertiesMessage>) => {
            const message = event.data;
            switch (message.type) {
                case 'state':
                    setState(previous => {
                        // Another file: the refusals were about the one shown before
                        if (previous && previous.fullPath !== message.state.fullPath) {
                            setResults({});
                        }
                        return message.state;
                    });
                    break;
                case 'writeResult':
                    setResults(previous => {
                        const { [message.tag]: _old, ...next } = previous;
                        return message.ok ? next : {
                            ...next,
                            [message.tag]: {
                                text: t(message.message ?? 'The change was not written.', ...(message.messageArgs ?? [])),
                                ...(message.line !== undefined ? { line: message.line } : {}),
                            },
                        };
                    });
                    break;
            }
        };
        window.addEventListener('message', onMessage);
        api.postMessage({ type: 'ready' });
        return () => window.removeEventListener('message', onMessage);
    }, [api]);

    const post = useCallback((request: FilePropertiesRequest) => {
        const tag = request.type === 'setMetadata' ? request.name : request.type === 'setItemType' ? ITEM_TYPE_TAG : undefined;
        if (tag) {
            setResults(previous => {
                const { [tag]: _old, ...next } = previous;
                return next;
            });
        }
        api.postMessage(request);
    }, [api]);

    if (!state) {
        return <h1>{t('Properties')}</h1>;
    }

    // Writes need MSBuild's answer first: it tells whether a value comes from the SDK
    const disabled = state.readOnly !== undefined || state.itemType === undefined || state.evaluation === 'pending';
    const status = (name: string) => state.metadata.find(entry => entry.name === name) ?? emptyStatus(name);
    const itemType = state.itemType ?? '';

    return (
        <>
            <style>{CSS + EXTRA_CSS}</style>
            <header className="pp-header">
                <h1>{state.fileName}</h1>
                <div className="pp-meta">
                    <span>{t('Project: {0}', state.projectName)}</span>
                    {state.linked && <span>{t('Linked file')}</span>}
                </div>
            </header>
            {state.readOnly && <div className="pp-evaluation" role="status">{t(state.readOnly, ...(state.readOnlyArgs ?? []))}</div>}
            {!state.readOnly && state.evaluation === 'outdated' && (
                <div className="pp-evaluation" role="status">{t('The project file has unsaved changes: save it to see the values MSBuild uses.')}</div>
            )}
            {!state.readOnly && state.evaluation === 'pending' && (
                <div className="pp-evaluation" role="status">{t('Asking MSBuild for the item of the file...')}</div>
            )}
            {!state.readOnly && state.evaluation === 'failed' && (
                <div className="pp-evaluation failed" role="status">{t('MSBuild did not answer: the values shown are the ones in the project file.')}</div>
            )}
            {state.itemType !== undefined && (
                <section className="pp-group" aria-labelledby="group-advanced">
                    <h2 id="group-advanced">{t('Advanced')}</h2>
                    <Field id="item-type" label={t('Build Action')} tag={ITEM_TYPE_TAG}
                        description={t('How the build uses the file: `Compile` compiles it, `Content` and `None` can be copied to the output, `EmbeddedResource` goes into the assembly.')}
                        error={results[ITEM_TYPE_TAG]} projectPath={state.projectPath} post={post}>
                        <div className="pp-select">
                            <Select id="item-type" aria-label={t('Build Action')} value={itemType} disabled={disabled}
                                options={state.itemTypes.map(type => ({ value: type, label: type }))}
                                onChange={value => value !== itemType && post({ type: 'setItemType', itemType: value })} />
                        </div>
                    </Field>
                    {FILE_METADATA.map(definition => (
                        <MetadataField key={definition.name} definition={definition} status={status(definition.name)} disabled={disabled}
                            error={results[definition.name]} projectPath={state.projectPath} post={post} />
                    ))}
                </section>
            )}
            <section className="pp-group" aria-labelledby="group-misc">
                <h2 id="group-misc">{t('Misc')}</h2>
                <Field id="file-name" label={t('File Name')} projectPath={state.projectPath} post={post}>
                    <span id="file-name" className="fp-readonly">{state.fileName}</span>
                </Field>
                <Field id="full-path" label={t('Full Path')} projectPath={state.projectPath} post={post}>
                    <span id="full-path" className="fp-readonly">{state.fullPath}</span>
                </Field>
            </section>
        </>
    );
};
