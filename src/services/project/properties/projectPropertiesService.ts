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
import { parseTargetFrameworks } from '../../../parsers/targetFrameworks';
import { diffRange } from '../../../parsers/xmlTextLines';
import { readDeclaration, type Declaration } from '../../../parsers/projectPropertyScanner';
import { isRefusal, removeProperty, setProperty, setTargetFrameworks, type CsprojWriteResult } from '../../../parsers/projectPropertyWriter';
import { readLaunchSettings, findProfile, isRunnableProfile, type ParsedLaunchSettings } from '../../../parsers/launchSettingsRead';
import { applyLaunchSettingsEdit, LaunchSettingsUnreadableError } from '../../../parsers/launchSettingsEdit';
import { buildAddEdit, buildDeleteEdit, buildDuplicateEdit, buildFieldChange, nameExists, snapshot, toEditable } from '../../debug/launch/launchProfileEdits';
import { BuildConfiguration } from '../../build/buildConfiguration';
import { OwnWrites } from '../../shared/ownWrites';
import { FRAMEWORKS_TAG, PROPERTY_CATALOG, sdkDefaultFor, type PropertyDefinition } from './propertyCatalog';
import { classifyProperty, type PropertyStatus } from './propertyClassification';
import { findOrigins, nearestBuildProps, type BuildFiles, type Origins } from './propertyOrigins';
import { queryProperties, type QueryOptions } from './msbuildProperties';
import type { EditableProfileFields, LaunchSettingsEdit } from '../../../types/launchSettings';
import type { LaunchProfileEntry, ProjectPropertiesState } from '../../../types/projectProperties';

export interface PropertiesIo {
    read(file: string): Promise<string>;
    readSync(file: string): string | undefined;
    exists(file: string): boolean;
    /** Writes `after`; `before` is what was read, so an open editor gets a minimal WorkspaceEdit */
    write(file: string, before: string, after: string): Promise<void>;
    query(projectPath: string, options: QueryOptions): Promise<Record<string, string> | undefined>;
    configuration(): string;
}

export type WriteResult = { ok: true } | Refusal;
type Refusal = { ok: false; message: string; messageArgs?: string[]; line?: number };

/** Frameworks MSBuild can be asked to evaluate a multi-targeted project for (with an OS suffix: net8.0-windows) */
const FRAMEWORK_PATTERN = /^net(\d+\.\d+|4\d+)(-[\w.]+)?$/i;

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
    write: async (file, before, after) => {
        const document = openDocument(file);
        if (document) {
            const change = diffRange(before, after);
            if (!change) {
                return;
            }
            const edit = new vscode.WorkspaceEdit();
            edit.replace(document.uri, new vscode.Range(document.positionAt(change.range.start), document.positionAt(change.range.end)), change.replacement);
            if (!await vscode.workspace.applyEdit(edit)) {
                throw new Error(`The change could not be applied to ${path.basename(file)}.`);
            }
            // Left unsaved on purpose: the change is the user's to save with whatever else they were editing
            return;
        }
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await fs.promises.writeFile(file, after, 'utf8');
        OwnWrites.record(file);
    },
    query: (projectPath, options) => queryProperties(projectPath, options),
    configuration: () => BuildConfiguration.active,
};

const fail = (message: string, ...messageArgs: string[]): Refusal => ({ ok: false, message, ...(messageArgs.length ? { messageArgs } : {}) });

export class ProjectPropertiesService {
    /** Evaluations by `${configuration}|${framework}`; undefined: MSBuild did not answer. Dropped after a write */
    private readonly evaluations = new Map<string, Record<string, string> | undefined>();
    /** The framework a multi-targeted project is shown for */
    private framework?: string;
    /** Every file the last classification read for origins (also missing ones, which may be created) */
    private originReads = new Set<string>();

    constructor(readonly projectPath: string, private readonly io: PropertiesIo = vscodeIo) { }

    get launchSettingsPath(): string {
        return path.join(path.dirname(this.projectPath), 'Properties', 'launchSettings.json');
    }

    /** The files read to tell where undeclared values come from (Directory.Build.props/targets and their imports) */
    originFiles(): string[] {
        return [...this.originReads];
    }

    /** The current state: from the files alone until MSBuild has answered for this configuration and framework */
    async read(): Promise<ProjectPropertiesState> {
        const text = await this.io.read(this.projectPath);
        const frameworks = await this.frameworksOf(text);
        if (frameworks.length < 2) {
            this.framework = undefined;
        } else if (!this.framework || !frameworks.includes(this.framework)) {
            this.framework = frameworks[0];
        }
        const key = this.key();
        const evaluated = this.evaluations.get(key);
        return {
            projectName: path.basename(this.projectPath, path.extname(this.projectPath)),
            projectPath: this.projectPath,
            configuration: this.io.configuration(),
            properties: this.classifyAll(text, evaluated),
            frameworks,
            framework: this.framework ?? frameworks[0],
            evaluation: !this.evaluations.has(key) ? 'pending' : evaluated ? 'done' : 'failed',
            ...this.readProfiles(),
        };
    }

    /** Asks MSBuild (once per configuration and framework; again after it failed) and answers the new state */
    async evaluate(): Promise<ProjectPropertiesState> {
        await this.read();
        const key = this.key();
        if (!this.evaluations.get(key)) {
            this.evaluations.set(key, await this.io.query(this.projectPath, { configuration: this.io.configuration(), framework: this.framework }));
        }
        return this.read();
    }

    async selectFramework(framework: string): Promise<ProjectPropertiesState> {
        this.framework = framework;
        return this.evaluate();
    }

    /** The project file or an imported file changed: ask MSBuild again */
    invalidate(): void {
        this.evaluations.clear();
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

    private async frameworksOf(text: string): Promise<string[]> {
        try {
            return (await parseTargetFrameworks(text)).filter(framework => FRAMEWORK_PATTERN.test(framework));
        } catch {
            return [];
        }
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
        // One field for two tags: the one the project declares decides (the writer never leaves both)
        const plural = readDeclaration(text, 'TargetFrameworks');
        const declaration = plural.state === 'none' ? readDeclaration(text, 'TargetFramework') : plural;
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

    private declarationOf(text: string, tag: string): Declaration {
        if (tag !== FRAMEWORKS_TAG) {
            return readDeclaration(text, tag);
        }
        const plural = readDeclaration(text, 'TargetFrameworks');
        return plural.state === 'none' ? readDeclaration(text, 'TargetFramework') : plural;
    }

    private async writeProperty(tag: string, mode: 'set' | 'override' | 'clear', edit: (text: string) => CsprojWriteResult, value?: string): Promise<WriteResult> {
        const definition = PROPERTY_CATALOG.find(entry => entry.tag === tag);
        if (!definition) {
            return fail('{0} is not a project property.', tag);
        }
        if (value !== undefined && /[\r\n]/.test(value)) {
            return fail('The value cannot contain line breaks.');
        }
        let text: string;
        try {
            text = await this.io.read(this.projectPath);
        } catch (error) {
            return fail('The project file cannot be read: {0}', error instanceof Error ? error.message : String(error));
        }

        // Classified again from the file as it is now: the page's copy can be stale
        const status = this.classifyAll(text, this.evaluations.get(this.key())).find(entry => entry.tag === tag)!;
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
        try {
            await this.io.write(this.projectPath, text, result.text);
        } catch (error) {
            return fail('The project file could not be written: {0}', error instanceof Error ? error.message : String(error));
        }
        this.invalidate();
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

    private readProfiles(): { profiles: LaunchProfileEntry[]; profilesError?: string } {
        const text = this.io.readSync(this.launchSettingsPath);
        if (text === undefined) {
            return { profiles: [] };
        }
        const { settings } = readLaunchSettings(text);
        const profiles = settings.profiles.map(profile => ({ name: profile.name, fields: toEditable(profile), runnable: isRunnableProfile(profile) }));
        try {
            // What an edit would do with the file: a file it would refuse is shown with the reason
            applyLaunchSettingsEdit(text, snapshot(settings));
            return { profiles };
        } catch (error) {
            return { profiles, profilesError: error instanceof LaunchSettingsUnreadableError ? error.reason : String(error) };
        }
    }

    /** Reads launchSettings.json (a missing file is empty: the first profile creates it), builds the edit, writes the result */
    private async editProfiles(build: (settings: ParsedLaunchSettings) => LaunchSettingsEdit | WriteResult): Promise<WriteResult> {
        const file = this.launchSettingsPath;
        const before = this.io.readSync(file) ?? '';
        const edit = build(readLaunchSettings(before).settings);
        if ('ok' in edit) {
            return edit;
        }
        let after: string;
        try {
            after = applyLaunchSettingsEdit(before, edit);
        } catch (error) {
            if (error instanceof LaunchSettingsUnreadableError) {
                return fail('launchSettings.json cannot be read: {0}', error.reason);
            }
            throw error;
        }
        if (after === before) {
            return { ok: true };
        }
        try {
            await this.io.write(file, before, after);
        } catch (error) {
            return fail('launchSettings.json could not be written: {0}', error instanceof Error ? error.message : String(error));
        }
        return { ok: true };
    }
}
