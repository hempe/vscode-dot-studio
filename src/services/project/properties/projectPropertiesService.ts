// Adapted from jomblebee/csharp-solution-explorer (MIT, Copyright (c) 2026 jomblebee): src/solutionExplorer/projectProperties/projectPropertiesService.ts
// The Project Properties tab's model: reads the project file (and the files MSBuild imports around it) before MSBuild
// answers, evaluates per configuration and framework, and writes only what the classification allows. Its I/O comes
// from `PropertiesIo`, so everything but `vscodeIo` is tested without vscode.
//
// Writes go through a WorkspaceEdit when the file is open in an editor (unsaved edits are kept, and the change is on
// the editor's undo stack; the document is left unsaved), else straight to disk. Names of launch profiles arrive in
// the requests: the tab asks for them in the page, this service never opens input boxes, pickers or dialogs.
// Messages are English keys with `{0}` placeholders (`messageArgs`), translated where shown.

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { t } from '../../../core/i18n';
import { parseTargetFrameworks } from '../../../parsers/targetFrameworks';
import { diffRange } from '../../../parsers/xmlTextLines';
import { readDeclaration, type Declaration } from '../../../parsers/projectPropertyScanner';
import { isRefusal, removeProperty, setProperty, setTargetFrameworks, type CsprojWriteResult } from '../../../parsers/projectPropertyWriter';
import { readBuildEvent, setBuildEvent } from '../../../parsers/projectBuildEvents';
import { readLaunchSettings, findProfile, isExecutableProfile, isRunnableProfile, type ParsedLaunchSettings } from '../../../parsers/launchSettingsRead';
import { applyLaunchSettingsEdit, LaunchSettingsUnreadableError } from '../../../parsers/launchSettingsEdit';
import { buildAddEdit, buildDeleteEdit, buildDuplicateEdit, buildFieldChange, nameExists, snapshot, toEditable } from '../../debug/launch/launchProfileEdits';
import { BuildConfiguration } from '../../build/buildConfiguration';
import { writeFileRetrying } from '../../shared/writeFileRetrying';
import { OwnWrites } from '../../shared/ownWrites';
import { FRAMEWORKS_TAG, PROPERTY_CATALOG, sdkDefaultFor, type PropertyDefinition } from './propertyCatalog';
import { classifyProperty, type PropertyStatus } from './propertyClassification';
import { findOrigins, nearestBuildProps, type BuildFiles, type Origins } from './propertyOrigins';
import { queryProperties, type QueryOptions } from './msbuildProperties';
import type { EditableProfileFields, LaunchSettingsEdit } from '../../../types/launchSettings';
import type { BuildEventKind, ProjectPropertiesState } from '../../../types/projectProperties';

export interface PropertiesIo {
    read(file: string): Promise<string>;
    readSync(file: string): string | undefined;
    exists(file: string): boolean;
    /** The file is open in an editor with unsaved changes (MSBuild, which reads the disk, does not see them) */
    isDirty(file: string): boolean;
    /** Writes `after`; `before` is what was read, so an open editor gets a minimal WorkspaceEdit */
    write(file: string, before: string, after: string): Promise<void>;
    query(projectPath: string, options: QueryOptions): Promise<Record<string, string> | undefined>;
    configuration(): string;
}

export type WriteResult = { ok: true } | Refusal;
type Refusal = { ok: false; message: string; messageArgs?: string[]; line?: number };

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

/** The open document is no longer the text the change was computed from (the user typed, another write landed) */
export class ChangedWhileSavingError extends Error {
    constructor(file: string) {
        super(`${path.basename(file)} changed while saving`);
        this.name = 'ChangedWhileSavingError';
    }
}

const openDocument = (file: string) => vscode.workspace.textDocuments.find(document => path.normalize(document.uri.fsPath) === path.normalize(file));

/** Reads open files from their editor (unsaved edits included), writes them through a WorkspaceEdit, others on disk */
export const vscodeIo: PropertiesIo = {
    read: async file => openDocument(file)?.getText() ?? fs.promises.readFile(file, 'utf8'),
    readSync: file => {
        const open = openDocument(file);
        if (open) {
            return open.getText();
        }
        try {
            return fs.readFileSync(file, 'utf8');
        } catch {
            return undefined;
        }
    },
    exists: file => openDocument(file) !== undefined || fs.existsSync(file),
    isDirty: file => openDocument(file)?.isDirty ?? false,
    write: async (file, before, after) => {
        const document = openDocument(file);
        if (document) {
            if (document.getText() !== before) {
                throw new ChangedWhileSavingError(file);
            }
            const change = diffRange(before, after);
            if (!change) {
                return;
            }
            const edit = new vscode.WorkspaceEdit();
            edit.replace(document.uri, new vscode.Range(document.positionAt(change.range.start), document.positionAt(change.range.end)), change.replacement);
            if (!await vscode.workspace.applyEdit(edit)) {
                throw new Error(t('The change could not be applied to {0}.', path.basename(file)));
            }
            // Left unsaved on purpose: the change is the user's to save with whatever else they were editing
            return;
        }
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        // MSBuild may still be reading the file after the previous write (on Windows nobody may write it meanwhile)
        await writeFileRetrying(file, after);
        OwnWrites.record(file);
    },
    query: (projectPath, options) => queryProperties(projectPath, options),
    configuration: () => BuildConfiguration.active,
};

/** Why an edit would refuse the launchSettings.json text (an edit of the profiles as they are is the test), or undefined; other errors are thrown */
function unreadable(text: string, settings: ParsedLaunchSettings): LaunchSettingsUnreadableError | undefined {
    try {
        applyLaunchSettingsEdit(text, snapshot(settings));
        return undefined;
    } catch (error) {
        if (error instanceof LaunchSettingsUnreadableError) {
            return error;
        }
        throw error;
    }
}

const NO_BUILD_EVENTS = { pre: { command: '', form: 'none' }, post: { command: '', form: 'none' } } as const;

const fail = (message: string, ...messageArgs: string[]): Refusal => ({ ok: false, message, ...(messageArgs.length ? { messageArgs } : {}) });

export class ProjectPropertiesService {
    /** Evaluations by `${configuration}|${framework}`; undefined: MSBuild did not answer. Dropped after a write */
    private readonly evaluations = new Map<string, Record<string, string> | undefined>();
    /** The framework a multi-targeted project is shown for */
    private framework?: string;
    /** Every file the last classification read for origins (also missing ones, which may be created) */
    private originReads = new Set<string>();
    /** Bumped by `invalidate()` (and so by every write): an evaluation that started before is dropped */
    private generation = 0;
    /** Running evaluations by key, shared by concurrent `evaluate()` calls */
    private readonly running = new Map<string, Promise<void>>();
    /** Writes run one after the other, each reading the file after the previous one wrote it */
    private writes: Promise<unknown> = Promise.resolve();

    constructor(readonly projectPath: string, private readonly io: PropertiesIo = vscodeIo) { }

    get launchSettingsPath(): string {
        return path.join(path.dirname(this.projectPath), 'Properties', 'launchSettings.json');
    }

    /** The files read to tell where undeclared values come from (Directory.Build.props/targets and their imports) */
    originFiles(): string[] {
        return [...this.originReads];
    }

    /**
     * The current state: from the files alone until MSBuild has answered for this configuration and framework, and
     * while the open project file has unsaved changes ('outdated'). Never throws: an unreadable project file is
     * answered with `projectError`.
     */
    async read(): Promise<ProjectPropertiesState> {
        const base = {
            projectName: path.basename(this.projectPath, path.extname(this.projectPath)),
            projectPath: this.projectPath,
            launchSettingsPath: this.launchSettingsPath,
            configuration: this.io.configuration(),
        };
        const text = await this.readProject();
        if (typeof text !== 'string') {
            return { ...base, properties: [], frameworks: [], buildEvents: NO_BUILD_EVENTS, evaluation: 'failed', projectError: text.message, projectErrorArgs: text.messageArgs, ...this.readProfiles() };
        }
        const frameworks = await this.selectFrameworkOf(text);
        const key = this.key();
        const dirty = this.io.isDirty(this.projectPath);
        const evaluated = dirty ? undefined : this.evaluations.get(key);
        return {
            ...base,
            properties: this.classifyAll(text, evaluated),
            frameworks,
            framework: this.framework ?? frameworks[0],
            buildEvents: { pre: readBuildEvent(text, 'pre'), post: readBuildEvent(text, 'post') },
            evaluation: dirty ? 'outdated' : !this.evaluations.has(key) ? 'pending' : evaluated ? 'done' : 'failed',
            ...this.readProfiles(),
        };
    }

    /**
     * Asks MSBuild (once per configuration and framework; again after it failed) and answers the new state. Not while
     * the open project file has unsaved changes: MSBuild would read the file on disk. On save (and on any change of
     * the project or an imported file) call `invalidate()` and then `evaluate()`.
     */
    async evaluate(): Promise<ProjectPropertiesState> {
        const text = await this.readProject();
        if (typeof text === 'string' && !this.io.isDirty(this.projectPath)) {
            await this.selectFrameworkOf(text);
            const key = this.key();
            if (!this.evaluations.get(key)) {
                let running = this.running.get(key);
                if (!running) {
                    const generation = this.generation;
                    const options = { configuration: this.io.configuration(), framework: this.framework };
                    running = this.io.query(this.projectPath, options).then(values => {
                        // The files changed while MSBuild evaluated: its answer describes the old ones
                        if (generation === this.generation) {
                            this.evaluations.set(key, values);
                        }
                    }).finally(() => {
                        if (this.running.get(key) === running) {
                            this.running.delete(key);
                        }
                    });
                    this.running.set(key, running);
                }
                await running;
            }
        }
        return this.read();
    }

    async selectFramework(framework: string): Promise<ProjectPropertiesState> {
        this.framework = framework;
        return this.evaluate();
    }

    /** The project file or an imported file changed (or was saved): the next `evaluate()` asks MSBuild again */
    invalidate(): void {
        this.generation++;
        this.evaluations.clear();
        this.running.clear();
    }

    async setProperty(tag: string, value: string): Promise<WriteResult> {
        return this.writeProperty(tag, 'set', text => tag === FRAMEWORKS_TAG ? setTargetFrameworks(text, value.split(';')) : setProperty(text, tag, value), value);
    }

    /** Declares an inherited (or not yet verified) value in this project */
    async overrideProperty(tag: string, value: string): Promise<WriteResult> {
        return this.writeProperty(tag, 'override', text => tag === FRAMEWORKS_TAG ? setTargetFrameworks(text, value.split(';')) : setProperty(text, tag, value, { insertOnly: true }), value);
    }

    /** Removes the project's own declaration: the value then comes from the imports or the SDK */
    async clearProperty(tag: string): Promise<WriteResult> {
        if (tag === FRAMEWORKS_TAG) {
            return fail('A project needs a target framework.');
        }
        return this.writeProperty(tag, 'clear', text => removeProperty(text, tag));
    }

    /** Sets the pre-build or post-build event (lines separated by \n); an empty command removes it */
    async setBuildEvent(event: BuildEventKind, command: string): Promise<WriteResult> {
        return this.serialized(async () => {
            const text = await this.readProject();
            if (typeof text !== 'string') {
                return text;
            }
            const result = setBuildEvent(text, event, command);
            const at = (refusal: Refusal) => result.line !== undefined ? { ...refusal, line: result.line } : refusal;
            switch (result.outcome) {
                case 'refusedConditioned':
                    return at(fail('The build event runs under a condition ({0}). Edit the project file.', (result.blockingConditions ?? []).join(', ')));
                case 'refusedComplex': {
                    const reason = readBuildEvent(text, event).readOnly;
                    return at(reason === 'both' ? fail('The project runs this build event twice, from a target and from a property. Edit the project file.')
                        : reason === 'cdata' ? fail('The value is in a CDATA section. Edit the project file.')
                            : fail('The build event is more than one command line in the project file. Edit the project file.'));
                }
                case 'refusedMalformed':
                    return at(fail('The project file cannot be read as XML.'));
                case 'unchanged':
                    return { ok: true };
            }
            this.invalidate();
            try {
                await this.io.write(this.projectPath, text, result.text);
            } catch (error) {
                return error instanceof ChangedWhileSavingError
                    ? fail('The project file changed while saving. Try again.')
                    : fail('The project file could not be written: {0}', errorText(error));
            } finally {
                this.invalidate();
            }
            return { ok: true };
        });
    }

    async addProfile(name: string): Promise<WriteResult> {
        const wanted = name.trim();
        return this.editProfiles(settings =>
            !wanted ? fail('Enter a profile name.')
                : nameExists(settings, wanted) ? fail('A profile named {0} already exists.', wanted)
                    : buildAddEdit(settings, wanted, 'Project'));
    }

    async renameProfile(name: string, newName: string): Promise<WriteResult> {
        const wanted = newName.trim();
        return this.editProfiles(settings => {
            const profile = findProfile(settings, name);
            return !profile ? fail('There is no profile named {0}.', name)
                : !wanted ? fail('Enter a profile name.')
                    : nameExists(settings, wanted, profile.name) ? fail('A profile named {0} already exists.', wanted)
                        : buildFieldChange(settings, profile.name, () => undefined, wanted);
        });
    }

    async duplicateProfile(name: string, newName: string): Promise<WriteResult> {
        const wanted = newName.trim();
        return this.editProfiles(settings => {
            const profile = findProfile(settings, name);
            return !profile ? fail('There is no profile named {0}.', name)
                : !wanted ? fail('Enter a profile name.')
                    : nameExists(settings, wanted) ? fail('A profile named {0} already exists.', wanted)
                        : buildDuplicateEdit(settings, profile, wanted);
        });
    }

    async deleteProfile(name: string): Promise<WriteResult> {
        return this.editProfiles(settings => {
            const profile = findProfile(settings, name);
            return profile ? buildDeleteEdit(settings, profile.name) : fail('There is no profile named {0}.', name);
        });
    }

    /** Replaces the profile's editable fields with `fields` (a field left out is removed) */
    async setProfileFields(name: string, fields: EditableProfileFields): Promise<WriteResult> {
        return this.editProfiles(settings => {
            const profile = findProfile(settings, name);
            return profile
                ? buildFieldChange(settings, profile.name, current => {
                    for (const key of Object.keys(current)) {
                        delete (current as unknown as Record<string, unknown>)[key];
                    }
                    Object.assign(current, fields);
                })
                : fail('There is no profile named {0}.', name);
        });
    }

    private key(): string {
        return `${this.io.configuration()}|${this.framework ?? ''}`;
    }

    /** The project file's text, or why it cannot be read */
    private async readProject(): Promise<string | Refusal> {
        try {
            return await this.io.read(this.projectPath);
        } catch (error) {
            return fail('The project file cannot be read: {0}', errorText(error));
        }
    }

    /**
     * The frameworks of the picker (MSBuild evaluates each of them per target; entries built from `$(…)` left out), and
     * the one to evaluate for: a project declaring TargetFrameworks is evaluated for one of them (the chosen one, else
     * the first), never as the outer build, whose values are not those of any target
     */
    private async selectFrameworkOf(text: string): Promise<string[]> {
        let frameworks: string[];
        try {
            frameworks = (await parseTargetFrameworks(text)).filter(framework => framework !== '' && !framework.includes('$('));
        } catch {
            frameworks = [];
        }
        if (readDeclaration(text, 'TargetFrameworks').state === 'none' || frameworks.length === 0) {
            this.framework = undefined;
        } else if (!this.framework || !frameworks.includes(this.framework)) {
            this.framework = frameworks[0];
        }
        return frameworks;
    }

    /** The evaluation the classification may use: none while the open project file has unsaved changes */
    private currentEvaluation(): Record<string, string> | undefined {
        return this.io.isDirty(this.projectPath) ? undefined : this.evaluations.get(this.key());
    }

    /** Runs `write` after the writes before it have finished */
    private serialized<T>(write: () => Promise<T>): Promise<T> {
        const result = this.writes.then(write, write);
        this.writes = result.catch(() => undefined);
        return result;
    }

    /** Directory.Build.props and .targets: as MSBuild reported them, else the nearest props file (MSBuild's own rule) */
    private buildFiles(evaluated: Record<string, string> | undefined): BuildFiles {
        if (evaluated) {
            return { props: evaluated.DirectoryBuildPropsPath || undefined, targets: evaluated.DirectoryBuildTargetsPath || undefined };
        }
        return { props: nearestBuildProps(this.projectPath, this.io.exists) };
    }

    private classifyAll(text: string, evaluated: Record<string, string> | undefined): PropertyStatus[] {
        const sdk = /<Project\b[^>]*\bSdk\s*=\s*"([^"]+)"/.exec(text)?.[1];
        const files = this.buildFiles(evaluated);
        // One read per file for all the tags
        const cache = new Map<string, string | undefined>();
        const read = (file: string) => {
            const key = path.normalize(file);
            if (!cache.has(key)) {
                cache.set(key, this.io.readSync(key));
            }
            return cache.get(key);
        };
        const origins = (tag: string) => findOrigins(tag, files, read, this.io.exists);
        const statuses = PROPERTY_CATALOG.map(definition => this.classify(definition, text, sdk, evaluated, origins));
        this.originReads = new Set(cache.keys());
        return statuses;
    }

    private classify(definition: PropertyDefinition, text: string, sdk: string | undefined, evaluated: Record<string, string> | undefined, origins: (tag: string) => Origins): PropertyStatus {
        if (definition.editor !== 'frameworks') {
            return classifyProperty({
                definition,
                declaration: readDeclaration(text, definition.tag),
                origins: origins(definition.tag),
                evaluated: evaluated?.[definition.tag],
                sdkDefault: sdkDefaultFor(definition, sdk),
            });
        }
        // One field for two tags
        const declaration = this.declarationOf(text, FRAMEWORKS_TAG);
        const pluralOrigins = origins('TargetFrameworks');
        const singularOrigins = origins('TargetFramework');
        return {
            ...classifyProperty({
                definition,
                declaration,
                origins: { imported: pluralOrigins.imported ?? singularOrigins.imported, later: pluralOrigins.later ?? singularOrigins.later },
                evaluated: evaluated ? (evaluated.TargetFrameworks || evaluated.TargetFramework || '') : undefined,
            }),
            tag: FRAMEWORKS_TAG,
        };
    }

    /** The project's declaration of `tag`; for the target framework field, the tag the project declares (the writer never leaves both) */
    private declarationOf(text: string, tag: string): Declaration {
        if (tag !== FRAMEWORKS_TAG) {
            return readDeclaration(text, tag);
        }
        const plural = readDeclaration(text, 'TargetFrameworks');
        return plural.state === 'none' ? readDeclaration(text, 'TargetFramework') : plural;
    }

    private writeProperty(tag: string, mode: 'set' | 'override' | 'clear', edit: (text: string) => CsprojWriteResult, value?: string): Promise<WriteResult> {
        return this.serialized(() => this.writePropertyNow(tag, mode, edit, value));
    }

    private async writePropertyNow(tag: string, mode: 'set' | 'override' | 'clear', edit: (text: string) => CsprojWriteResult, value?: string): Promise<WriteResult> {
        const definition = PROPERTY_CATALOG.find(entry => entry.tag === tag);
        if (!definition) {
            return fail('{0} is not a project property.', tag);
        }
        if (value !== undefined && /[\r\n]/.test(value)) {
            return fail('The value cannot contain line breaks.');
        }
        let text = await this.readProject();
        if (typeof text !== 'string') {
            return text;
        }

        // Classified again from the file as it is now: the page's copy can be stale
        let status = this.classifyAll(text, this.currentEvaluation()).find(entry => entry.tag === tag)!;
        // Not verified because a write just before made MSBuild's answer stale (the page still showed the field editable):
        // asked again, and decided on its answer instead of refusing
        if (mode === 'set' && status.origin === 'unknown' && !this.io.isDirty(this.projectPath) && !this.evaluations.has(this.key())) {
            await this.evaluate();
            text = await this.readProject();
            if (typeof text !== 'string') {
                return text;
            }
            status = this.classifyAll(text, this.currentEvaluation()).find(entry => entry.tag === tag)!;
        }
        const declared = this.declarationOf(text, tag).state !== 'none';
        if (mode === 'override' && declared) {
            return fail('{0} is already set in this project.', tag);
        }
        if (status.origin === 'overridden' && mode !== 'clear' || mode === 'set' && !status.editable) {
            return status.note ? fail(status.note, ...(status.noteArgs ?? [])) : fail('{0} cannot be edited here.', tag);
        }

        const result = edit(text);
        if (isRefusal(result.outcome)) {
            const refused = this.refusal(text, tag, result);
            return result.line !== undefined ? { ...refused, line: result.line } : refused;
        }
        if (result.outcome === 'unchanged' || result.text === text) {
            return { ok: true };
        }
        // An evaluation still running describes the file before this write
        this.invalidate();
        try {
            await this.io.write(this.projectPath, text, result.text);
        } catch (error) {
            return error instanceof ChangedWhileSavingError
                ? fail('The project file changed while saving. Try again.')
                : fail('The project file could not be written: {0}', errorText(error));
        } finally {
            this.invalidate();
        }
        return { ok: true };
    }

    private refusal(text: string, tag: string, result: CsprojWriteResult): Refusal {
        switch (result.outcome) {
            case 'refusedConditioned':
                return fail('The value is set under a condition ({0}). Edit the project file.', (result.blockingConditions ?? []).join(', '));
            case 'refusedMultiLine': {
                const declaration = tag === FRAMEWORKS_TAG
                    ? [readDeclaration(text, 'TargetFrameworks'), readDeclaration(text, 'TargetFramework')].find(entry => entry.state === 'unwritable')
                    : readDeclaration(text, tag);
                return declaration?.state === 'unwritable' && declaration.reason === 'cdata'
                    ? fail('The value is in a CDATA section. Edit the project file.')
                    : fail('The value spans several lines. Edit the project file.');
            }
            case 'refusedInvalidValue':
                return tag === FRAMEWORKS_TAG ? fail('A project needs a target framework.') : fail('The value cannot contain line breaks.');
            default:
                return fail('The project file cannot be read as XML.');
        }
    }

    private readProfiles(): Pick<ProjectPropertiesState, 'profiles' | 'profilesError' | 'profilesErrorArgs'> {
        const text = this.io.readSync(this.launchSettingsPath);
        if (text === undefined) {
            return { profiles: [] };
        }
        const { settings } = readLaunchSettings(text);
        const profiles = settings.profiles.map(profile => ({ name: profile.name, fields: toEditable(profile), runnable: isRunnableProfile(profile) || isExecutableProfile(profile) }));
        try {
            const problem = unreadable(text, settings);
            return problem === undefined ? { profiles } : { profiles, profilesError: problem.messageKey, profilesErrorArgs: [...problem.messageArgs] };
        } catch (error) {
            return { profiles, profilesError: 'launchSettings.json cannot be read: {0}', profilesErrorArgs: [errorText(error)] };
        }
    }

    /** Reads launchSettings.json (a missing file is empty: the first profile creates it), builds the edit, writes the result */
    private editProfiles(build: (settings: ParsedLaunchSettings) => LaunchSettingsEdit | WriteResult): Promise<WriteResult> {
        return this.serialized(async () => {
            const file = this.launchSettingsPath;
            try {
                const before = this.io.readSync(file) ?? '';
                const { settings } = readLaunchSettings(before);
                // First: a malformed file reads as "no profiles", which would answer "There is no profile named …"
                const problem = unreadable(before, settings);
                if (problem !== undefined) {
                    return fail(problem.messageKey, ...problem.messageArgs);
                }
                const edit = build(settings);
                if ('ok' in edit) {
                    return edit;
                }
                const after = applyLaunchSettingsEdit(before, edit);
                if (after !== before) {
                    await this.io.write(file, before, after);
                }
                return { ok: true };
            } catch (error) {
                return error instanceof LaunchSettingsUnreadableError ? fail(error.messageKey, ...error.messageArgs)
                    : error instanceof ChangedWhileSavingError ? fail('launchSettings.json changed while saving. Try again.')
                        : fail('launchSettings.json could not be written: {0}', errorText(error));
            }
        });
    }
}
