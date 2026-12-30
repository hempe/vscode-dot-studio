// The file Properties tab's model: what MSBuild evaluates for one file of a project (its item type and metadata, and
// the Build Actions the project offers), what the project file itself declares for it, and the writes of a Build
// Action or a metadata value (itemMetadataEdits). I/O through `PropertiesIo` like the project Properties tab: an open
// project file is edited in its editor (left unsaved), a closed one on disk.

import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { vscodeIo, ChangedWhileSavingError, type PropertiesIo, type WriteResult } from '../properties/projectPropertiesService';
import { BACKGROUND_MSBUILD_ARGS } from '../../build/buildOptions';
import { ITEM_TYPES, crossTargetingFramework, parseMsbuildJson, pathKey } from './projectItems';
import { ProjectItemsService } from './projectItemsService';
import { changeItemType, findFileItems, metadataOf, setItemMetadata } from './itemMetadataEdits';
import { FILE_METADATA, buildActions, isDefaultValue } from '../../../types/fileMetadataCatalog';
import type { FileMetadataStatus, FilePropertiesState } from '../../../types/fileProperties';

const execFileAsync = promisify(execFile);

/** A cold evaluation may restore first; longer than this and the page says MSBuild did not answer */
const TIMEOUT_MS = 60_000;
const AVAILABLE_ITEM_NAME = 'AvailableItemName';

/** What MSBuild evaluates for the file */
export interface FileEvaluation {
    /** Per item type that lists the file, its metadata (custom and well-known) */
    readonly types: ReadonlyMap<string, Readonly<Record<string, string>>>;
    /** The project's `AvailableItemName` items: the Build Actions Visual Studio offers */
    readonly available: readonly string[];
}

export type RunMsbuildArgs = (projectPath: string, args: readonly string[]) => Promise<string>;

const runDotnetMsbuild: RunMsbuildArgs = async (projectPath, args) => (await execFileAsync('dotnet',
    ['msbuild', projectPath, '-nologo', ...args, ...BACKGROUND_MSBUILD_ARGS],
    { cwd: path.dirname(projectPath), timeout: TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, windowsHide: true })).stdout;

/** Reads the evaluation's output for the file; undefined when it is not MSBuild's JSON */
export function parseFileEvaluation(output: string, projectDir: string, file: string): FileEvaluation | undefined {
    const parsed = parseMsbuildJson(output);
    if (!parsed) {
        return undefined;
    }
    const wanted = pathKey(path.normalize(file));
    const types = new Map<string, Record<string, string>>();
    for (const [itemType, items] of Object.entries(parsed.Items ?? {})) {
        if (itemType === AVAILABLE_ITEM_NAME) {
            continue;
        }
        for (const item of items as unknown as Record<string, unknown>[]) {
            const identity = typeof item.Identity === 'string' ? item.Identity : undefined;
            const fullPath = typeof item.FullPath === 'string' ? item.FullPath : identity ? path.resolve(projectDir, identity) : undefined;
            if (!fullPath || pathKey(path.normalize(fullPath)) !== wanted) {
                continue;
            }
            // A later item of the same type for the same file (a duplicate Include) is what the build sees last
            types.set(itemType, Object.fromEntries(Object.entries(item).map(([key, value]) => [key, String(value ?? '').trim()])));
        }
    }
    const available = ((parsed.Items?.[AVAILABLE_ITEM_NAME] ?? []) as unknown as Record<string, unknown>[])
        .map(item => typeof item.Identity === 'string' ? item.Identity.trim() : '')
        .filter(Boolean);
    return { types, available };
}

/** The type a file several item types list is shown with: what it is built as, not the `None` other globs give it too */
export function primaryItemType(types: Iterable<string>): string | undefined {
    const list = [...types];
    const rank = (type: string) => {
        const index = (ITEM_TYPES as readonly string[]).indexOf(type);
        return index < 0 ? ITEM_TYPES.length : index;
    };
    const ordered = list.sort((a, b) => rank(a) - rank(b));
    return ordered.find(type => type !== 'None') ?? ordered[0];
}

/** Evaluates the project (its first framework when multi-targeted) for the file items and the available Build Actions */
export async function evaluateFile(projectPath: string, file: string, configuration: string | undefined, run: RunMsbuildArgs = runDotnetMsbuild): Promise<FileEvaluation | undefined> {
    const args = [
        `-getItem:${[...ITEM_TYPES, AVAILABLE_ITEM_NAME].join(',')}`, '-getProperty:TargetFramework,TargetFrameworks',
        // WPF declares its Build Actions (Page, Resource, ...) only for Visual Studio (Microsoft.WinFX.targets); an evaluation without
        // targets, so nothing else of Visual Studio's build changes
        '-p:BuildingInsideVisualStudio=true',
        ...(configuration ? [`-p:Configuration=${configuration}`] : []),
    ];
    try {
        const output = await run(projectPath, args);
        const framework = crossTargetingFramework(output);
        return parseFileEvaluation(framework ? await run(projectPath, [...args, `-p:TargetFramework=${framework}`]) : output, path.dirname(projectPath), file);
    } catch {
        return undefined;
    }
}

const fail = (message: string, ...messageArgs: string[]): WriteResult => ({ ok: false, message, ...(messageArgs.length ? { messageArgs } : {}) });

const lineAt = (text: string, offset: number) => text.slice(0, offset).split('\n').length - 1;

export class FilePropertiesService {
    private evaluation: FileEvaluation | undefined;
    private evaluated: 'pending' | 'done' | 'failed' = 'pending';
    /** Bumped by every write and change: an evaluation that started before is dropped */
    private generation = 0;
    private writes: Promise<unknown> = Promise.resolve();

    constructor(
        readonly projectPath: string,
        readonly file: string,
        private readonly io: PropertiesIo = vscodeIo,
        private readonly run: RunMsbuildArgs = runDotnetMsbuild,
        /** The item type the tree knows (the last evaluation of the project), shown until MSBuild answers */
        private readonly knownType: () => string | undefined = () => ProjectItemsService.instance.get(projectPath)?.itemTypeOf(file),
        /** After a write on disk: the project evaluates its items again (the tree, Exclude, Include) */
        private readonly projectChanged: () => Promise<void> = async () => undefined,
    ) { }

    /** The project file or a file it imports changed: the next `evaluate()` asks MSBuild again */
    invalidate(): void {
        this.generation++;
        this.evaluated = 'pending';
    }

    /** The state from the project file and the last evaluation */
    async read(): Promise<FilePropertiesState> {
        let text: string | undefined;
        try {
            text = await this.io.read(this.projectPath);
        } catch {
            text = undefined;
        }
        return this.state(text);
    }

    /** Asks MSBuild, then the state with its answer */
    async evaluate(): Promise<FilePropertiesState> {
        await this.askMsbuild();
        return this.read();
    }

    private async askMsbuild(): Promise<void> {
        const generation = this.generation;
        const result = await evaluateFile(this.projectPath, this.file, this.io.configuration(), this.run);
        if (generation === this.generation) {
            this.evaluation = result ?? this.evaluation;
            this.evaluated = result ? 'done' : 'failed';
        }
    }

    private state(text: string | undefined): FilePropertiesState {
        const projectDir = path.dirname(this.projectPath);
        const evaluatedType = this.evaluation ? primaryItemType(this.evaluation.types.keys()) : undefined;
        const itemType = this.evaluated === 'done' || this.evaluation ? evaluatedType : this.knownType();
        const evaluatedMetadata = itemType ? this.evaluation?.types.get(itemType) : undefined;
        const elements = text !== undefined && itemType
            ? findFileItems(text, projectDir, this.file).filter(element => element.itemType === itemType && element.attribute !== 'Remove')
            : [];
        const metadata: FileMetadataStatus[] = FILE_METADATA.map(definition => {
            let declared: { value: string; line: number; conditioned: boolean } | undefined;
            for (const element of elements) {
                for (const entry of metadataOf(text!, element)) {
                    if (entry.name.toLowerCase() === definition.name.toLowerCase()) {
                        declared = { value: entry.value, line: lineAt(text!, entry.start), conditioned: entry.conditioned || element.conditioned };
                    }
                }
            }
            // An unsaved project file: what it declares is newer than what MSBuild read from the disk
            const outdated = this.io.isDirty(this.projectPath);
            // A conditioned declaration MSBuild left out (its condition is false for the configuration or the first framework) is not the value
            const value = declared && (outdated || !evaluatedMetadata) ? declared.value
                : evaluatedMetadata?.[definition.name] ?? (declared && !declared.conditioned ? declared.value : '');
            return {
                name: definition.name,
                value,
                origin: declared ? 'declared' : 'default',
                ...(declared?.conditioned ? { conditioned: true } : {}),
                ...(declared ? { line: declared.line } : {}),
            };
        });
        const linked = !!evaluatedMetadata?.Link || !isInside(projectDir, this.file);
        const base = {
            fileName: path.basename(this.file),
            fullPath: this.file,
            projectName: path.basename(this.projectPath, path.extname(this.projectPath)),
            projectPath: this.projectPath,
            itemTypes: buildActions(this.evaluation?.available ?? [], itemType),
            metadata,
            linked,
            evaluation: this.io.isDirty(this.projectPath) ? 'outdated' as const : this.evaluated,
            ...(itemType ? { itemType } : {}),
        };
        if (text === undefined) {
            return { ...base, readOnly: 'The project file {0} cannot be read.', readOnlyArgs: [path.basename(this.projectPath)] };
        }
        if (!itemType && this.evaluated !== 'pending') {
            return { ...base, readOnly: '{0} is not part of the project: include it in the project to set its properties.', readOnlyArgs: [path.basename(this.file)] };
        }
        return base;
    }

    /** Writes one after the other, each reading the file after the previous one wrote it */
    private queue(write: () => Promise<WriteResult>): Promise<WriteResult> {
        const next = this.writes.then(write, write);
        this.writes = next.catch(() => undefined);
        return next;
    }

    private async write(edit: (text: string) => string): Promise<WriteResult> {
        const before = await this.io.read(this.projectPath);
        const after = edit(before);
        if (after === before) {
            return { ok: true };
        }
        try {
            await this.io.write(this.projectPath, before, after);
        } catch (error) {
            if (error instanceof ChangedWhileSavingError) {
                return fail('{0} changed while saving. Try again.', path.basename(this.projectPath));
            }
            throw error;
        }
        this.invalidate();
        if (!this.io.isDirty(this.projectPath)) {
            await this.projectChanged();
        }
        return { ok: true };
    }

    /**
     * The file's item type for a write. After a write (or a change) the last evaluation is of the older project file: a Build
     * Action changed a moment ago would still read as the old one, and the next write would edit the old type's items. MSBuild
     * is asked again first then (not for an unsaved project file: MSBuild reads the disk).
     */
    private async currentType(): Promise<string | undefined> {
        if (this.evaluation && this.evaluated === 'pending' && !this.io.isDirty(this.projectPath)) {
            await this.askMsbuild();
        }
        return this.evaluation ? primaryItemType(this.evaluation.types.keys()) : this.knownType();
    }

    /** Visual Studio's Build Action change */
    setItemType(to: string): Promise<WriteResult> {
        return this.queue(async () => {
            const from = await this.currentType();
            const type = to.trim();
            if (!from) {
                return fail('{0} is not part of the project: include it in the project to set its properties.', path.basename(this.file));
            }
            if (!/^[A-Za-z_][\w.-]*$/.test(type)) {
                return fail('{0} is not a valid Build Action.', type);
            }
            if (type === from) {
                return { ok: true };
            }
            // An item under a Condition is left alone (a Remove after it would take it out in every configuration)
            const text = await this.io.read(this.projectPath);
            const conditioned = findFileItems(text, path.dirname(this.projectPath), this.file)
                .find(element => element.itemType === from && element.attribute === 'Include' && element.conditioned);
            if (conditioned) {
                return { ...fail('{0} is included under a condition in the project file: change its Build Action there.', path.basename(this.file)), line: lineAt(text, conditioned.start) };
            }
            const alreadyInTarget = this.evaluation?.types.has(type) ?? false;
            return this.write(current => changeItemType(current, path.dirname(this.projectPath), this.file, { from, to: type, alreadyInTarget }));
        });
    }

    /**
     * Sets a metadata value. The default value (Do not copy, an empty Custom Tool) takes the declaration out of the
     * project file; when MSBuild then still gives another value (the Web SDK copies `appsettings.json`), the default
     * is written explicitly, as Visual Studio does.
     */
    setMetadata(name: string, rawValue: string): Promise<WriteResult> {
        return this.queue(async () => {
            const definition = FILE_METADATA.find(candidate => candidate.name === name);
            const itemType = await this.currentType();
            if (!definition) {
                return fail('{0} cannot be set here.', name);
            }
            if (!itemType) {
                return fail('{0} is not part of the project: include it in the project to set its properties.', path.basename(this.file));
            }
            const value = rawValue.trim();
            const projectDir = path.dirname(this.projectPath);
            const text = await this.io.read(this.projectPath);
            const declared = findFileItems(text, projectDir, this.file)
                .filter(element => element.itemType === itemType && element.attribute !== 'Remove' && !element.conditioned)
                .some(element => metadataOf(text, element).some(entry => !entry.conditioned && entry.name.toLowerCase() === name.toLowerCase()));
            if (!isDefaultValue(definition, value)) {
                return this.write(current => setItemMetadata(current, projectDir, this.file, itemType, name, value));
            }
            const evaluatedValue = this.evaluation?.types.get(itemType)?.[name] ?? '';
            if (!declared) {
                // Nothing declared: the value is from the SDK or an import; the default has to be written to win over it
                return isDefaultValue(definition, evaluatedValue)
                    ? { ok: true }
                    : this.write(current => setItemMetadata(current, projectDir, this.file, itemType, name, definition.defaultValue));
            }
            const removed = await this.write(current => setItemMetadata(current, projectDir, this.file, itemType, name, undefined));
            if (!removed.ok || this.io.isDirty(this.projectPath)) {
                return removed;
            }
            // Without the declaration the SDK's value may come back: then the default is written after all
            const after = await evaluateFile(this.projectPath, this.file, this.io.configuration(), this.run);
            const comesBack = after?.types.get(itemType)?.[name] ?? '';
            if (after && !isDefaultValue(definition, comesBack)) {
                return this.write(current => setItemMetadata(current, projectDir, this.file, itemType, name, definition.defaultValue));
            }
            return removed;
        });
    }
}

function isInside(folder: string, file: string): boolean {
    const relative = path.relative(folder, file);
    return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}
