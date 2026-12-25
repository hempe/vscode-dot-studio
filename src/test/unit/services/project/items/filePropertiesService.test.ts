vi.mock('vscode', () => ({ workspace: { textDocuments: [] }, window: {}, commands: { executeCommand: vi.fn() } }));

import { describe, expect, it, vi, type Mock } from "vitest";

import * as path from 'path';
import { FilePropertiesService, evaluateFile, parseFileEvaluation, primaryItemType, type RunMsbuildArgs } from '../../../../../services/project/items/filePropertiesService';
import { buildActions, isDefaultValue, FILE_METADATA } from '../../../../../types/fileMetadataCatalog';
import { ChangedWhileSavingError, type PropertiesIo } from '../../../../../services/project/properties/projectPropertiesService';

// The model of the file Properties tab: what MSBuild evaluates for the file, what the project file declares, and the
// writes. MSBuild and the files are fakes; paths come from `path`, so the tests run on Windows too.
const dir = path.resolve('/repo/App');
const projectPath = path.join(dir, 'App.csproj');
const at = (...parts: string[]) => path.join(dir, ...parts);
const data = at('data.json');

const project = (...items: string[]) => `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
  </PropertyGroup>
${items.length ? `  <ItemGroup>\n${items.map(item => `    ${item}`).join('\n')}\n  </ItemGroup>\n` : ''}</Project>
`;

type Items = Record<string, Record<string, string>[]>;
/** `dotnet msbuild -getItem` output: the items (each with Identity and FullPath) and the available Build Actions */
const msbuildJson = (items: Items, available: string[] = [], properties: Record<string, string> = { TargetFramework: 'net8.0', TargetFrameworks: '' }) =>
    JSON.stringify({
        Properties: properties,
        Items: { ...items, AvailableItemName: available.map(name => ({ Identity: name })) },
    });
const item = (file: string, metadata: Record<string, string> = {}) => ({ Identity: path.relative(dir, file), FullPath: file, ...metadata });

/** A project file in memory; `dirty` makes it an open editor with unsaved changes */
interface FakeIo {
    text: string | undefined;
    dirty: boolean;
    writes: string[];
    failWith: Error | undefined;
    read: Mock<(path: string) => Promise<string>>;
    write: Mock<(a: string, b: string, c: string) => Promise<void>>;
}
function fakeIo(initial: string) {
    const io: FakeIo & Record<string, unknown> = {
        text: initial as string | undefined,
        dirty: false,
        writes: [] as string[],
        failWith: undefined as Error | undefined,
        read: vi.fn(async (_file: string): Promise<string> => {
            if (io.text === undefined) {
                throw new Error('ENOENT');
            }
            return io.text;
        }),
        readSync: () => io.text,
        exists: () => io.text !== undefined,
        isDirty: () => io.dirty,
        write: vi.fn(async (_file: string, before: string, after: string): Promise<void> => {
            if (io.failWith) {
                throw io.failWith;
            }
            expect(io.text).toBe(before);
            io.text = after;
            io.writes.push(after);
        }),
        query: async () => undefined,
        configuration: () => 'Debug',
    };
    return io;
}

/** MSBuild answering from what `answer` returns for the project file's current text */
function fakeMsbuild(answer: (text: string) => string, io: ReturnType<typeof fakeIo>) {
    const calls: string[][] = [];
    const run: RunMsbuildArgs = async (_project, args) => {
        calls.push([...args]);
        return answer(io.text ?? '');
    };
    return { run, calls };
}

/** knownType: the item type the tree knows (null: the project does not contain the file) */
const service = (io: ReturnType<typeof fakeIo>, run: RunMsbuildArgs, knownType: string | null = 'None', projectChanged = vi.fn(async () => undefined), file = data) =>
    new FilePropertiesService(projectPath, file, io as unknown as PropertiesIo, run, () => knownType ?? undefined, projectChanged);

describe('parseFileEvaluation', () => {
    it('finds the file by FullPath, and by Identity relative to the project when FullPath is missing', () => {
        const output = `Restore...\n${msbuildJson({
            None: [{ Identity: 'data.json', CopyToOutputDirectory: 'Always' }],
            Content: [item(data, { CopyToOutputDirectory: ' PreserveNewest ' })],
            Compile: [item(at('Program.cs'))],
        })}`;
        const evaluation = parseFileEvaluation(output, dir, data)!;
        expect([...evaluation.types.keys()]).toEqual(['None', 'Content']);
        expect(evaluation.types.get('Content')!.CopyToOutputDirectory).toBe('PreserveNewest');
        expect(evaluation.types.get('None')!.CopyToOutputDirectory).toBe('Always');
    });

    it('a duplicate Include of the file: the last one is what the build sees', () => {
        const output = msbuildJson({ None: [item(data, { Generator: 'First' }), item(data, { Generator: 'Last' })] });
        expect(parseFileEvaluation(output, dir, data)!.types.get('None')!.Generator).toBe('Last');
    });

    it('reads the available Build Actions (AvailableItemName), which are not an item type of the file', () => {
        const output = msbuildJson({ None: [item(data)] }, ['Page', ' MauiImage ', '']);
        const evaluation = parseFileEvaluation(output, dir, data)!;
        expect(evaluation.available).toEqual(['Page', 'MauiImage']);
        expect([...evaluation.types.keys()]).toEqual(['None']);
    });

    it('compares paths as the file system does: Windows and macOS ignore case', () => {
        const upper = path.join(dir, 'DATA.JSON');
        const output = msbuildJson({ None: [item(upper)] });
        expect(parseFileEvaluation(output, dir, data)!.types.size).toBe(process.platform === 'linux' ? 0 : 1);
    });

    it('a linked file: Identity outside the project folder, found by its FullPath', () => {
        const linked = path.resolve(dir, '..', 'Shared', 'Link.cs');
        const output = msbuildJson({ Compile: [{ Identity: '..\\Shared\\Link.cs', FullPath: linked, Link: 'Link.cs' }] });
        expect(parseFileEvaluation(output, dir, linked)!.types.get('Compile')!.Link).toBe('Link.cs');
    });

    it('is undefined for output that is not MSBuild\'s JSON', () => {
        expect(parseFileEvaluation('error MSB1009: Project file does not exist.', dir, data)).toBeUndefined();
        expect(parseFileEvaluation('{ not json', dir, data)).toBeUndefined();
    });
});

describe('primaryItemType', () => {
    it('prefers what the file is built as over the None another glob gives it', () => {
        expect(primaryItemType(['None', 'Compile'])).toBe('Compile');
        expect(primaryItemType(['None', 'Content'])).toBe('Content');
        expect(primaryItemType(['None', 'MyCustomType'])).toBe('MyCustomType');
        expect(primaryItemType(['None'])).toBe('None');
        expect(primaryItemType([])).toBeUndefined();
    });

    it('of two known types, the one listed first in ITEM_TYPES', () => {
        expect(primaryItemType(['Content', 'Compile'])).toBe('Compile');
    });
});

describe('evaluateFile', () => {
    it('asks for the item types and the available Build Actions in the active configuration', async () => {
        const calls: string[][] = [];
        await evaluateFile(projectPath, data, 'Release', async (_p, args) => { calls.push([...args]); return msbuildJson({}); });
        expect(calls).toHaveLength(1);
        expect(calls[0]).toEqual(expect.arrayContaining(['-p:Configuration=Release', '-getProperty:TargetFramework,TargetFrameworks']));
        expect(calls[0].find(arg => arg.startsWith('-getItem:'))).toMatch(/Compile.*AvailableItemName/);
    });

    it('evaluates a multi-targeted project for its first framework', async () => {
        const calls: string[][] = [];
        const evaluation = await evaluateFile(projectPath, data, undefined, async (_p, args) => {
            calls.push([...args]);
            return args.includes('-p:TargetFramework=net8.0')
                ? msbuildJson({ None: [item(data)] })
                : msbuildJson({}, [], { TargetFramework: '', TargetFrameworks: ' net8.0 ; net9.0' });
        });
        expect(calls).toHaveLength(2);
        expect(evaluation!.types.has('None')).toBe(true);
    });

    it('is undefined when MSBuild fails or times out, or does not answer with JSON', async () => {
        expect(await evaluateFile(projectPath, data, undefined, async () => { throw Object.assign(new Error('timed out'), { killed: true }); })).toBeUndefined();
        expect(await evaluateFile(projectPath, data, undefined, async () => 'MSBUILD : error MSB1011')).toBeUndefined();
    });
});

describe('buildActions: the Build Action list', () => {
    it('holds the common types and the available ones, without duplicates (any case) or non-Build-Actions, sorted', () => {
        const list = buildActions(['Page', 'page', 'MauiImage', 'Folder', 'PackageReference', 'Compile', ''], undefined);
        expect(list).toContain('MauiImage');
        expect(list.filter(type => type.toLowerCase() === 'page')).toEqual(['Page']);
        expect(list).not.toContain('Folder');
        expect(list).not.toContain('PackageReference');
        expect(list.filter(type => type === 'Compile')).toHaveLength(1);
        expect(list).toEqual([...list].sort((a, b) => a.localeCompare(b)));
    });

    it('includes the file\'s own type, also one nobody lists', () => {
        expect(buildActions([], 'Protobuf')).toContain('Protobuf');
    });
});

describe('isDefaultValue', () => {
    const copy = FILE_METADATA.find(definition => definition.name === 'CopyToOutputDirectory')!;
    const generator = FILE_METADATA.find(definition => definition.name === 'Generator')!;
    it('Never and empty are "Do not copy"; an empty Custom Tool is the default', () => {
        expect(isDefaultValue(copy, 'never')).toBe(true);
        expect(isDefaultValue(copy, ' ')).toBe(true);
        expect(isDefaultValue(copy, 'Always')).toBe(false);
        expect(isDefaultValue(generator, '')).toBe(true);
        expect(isDefaultValue(generator, 'ResXFileCodeGenerator')).toBe(false);
    });
});

describe('FilePropertiesService states', () => {
    it('pending: before MSBuild answers, the type the tree knows and the values the project file declares', async () => {
        const io = fakeIo(project('<None Update="data.json" CopyToOutputDirectory="Always" />'));
        const state = await service(io, async () => '').read();
        expect(state).toEqual(expect.objectContaining({ evaluation: 'pending', itemType: 'None', fileName: 'data.json', fullPath: data, projectName: 'App', linked: false }));
        expect(state.metadata.find(entry => entry.name === 'CopyToOutputDirectory')).toEqual({ name: 'CopyToOutputDirectory', value: 'Always', origin: 'declared', line: 5 });
        expect(state.readOnly).toBeUndefined();
    });

    it('done: the evaluated values, Set here for what the project file declares and Default for what comes from the SDK', async () => {
        const io = fakeIo(project('<Content Update="data.json" Generator="Gen" />'));
        const { run } = fakeMsbuild(() => msbuildJson({ None: [item(data)], Content: [item(data, { CopyToOutputDirectory: 'PreserveNewest', Generator: 'Gen' })] }, ['RazorComponent']), io);
        const state = await service(io, run).evaluate();
        expect(state.evaluation).toBe('done');
        expect(state.itemType).toBe('Content');
        expect(state.itemTypes).toContain('RazorComponent');
        expect(state.metadata).toEqual([
            { name: 'CopyToOutputDirectory', value: 'PreserveNewest', origin: 'default' },
            { name: 'Generator', value: 'Gen', origin: 'declared', line: 5 },
            { name: 'CustomToolNamespace', value: '', origin: 'default' },
        ]);
    });

    it('failed: MSBuild gave no answer, the values the project file declares', async () => {
        const io = fakeIo(project('<None Update="data.json" CopyToOutputDirectory="Always" />'));
        const state = await service(io, async () => { throw new Error('timeout'); }).evaluate();
        expect(state.evaluation).toBe('failed');
        expect(state.itemType).toBe('None');
        expect(state.metadata[0].value).toBe('Always');
        expect(state.readOnly).toBeUndefined();
    });

    it('outdated: the open project file has unsaved changes, its declared values win over what MSBuild read from the disk', async () => {
        const io = fakeIo(project('<None Update="data.json" CopyToOutputDirectory="Always" />'));
        const { run } = fakeMsbuild(() => msbuildJson({ None: [item(data, { CopyToOutputDirectory: 'Never' })] }), io);
        const files = service(io, run);
        await files.evaluate();
        io.dirty = true;
        const state = await files.read();
        expect(state.evaluation).toBe('outdated');
        expect(state.metadata[0]).toEqual(expect.objectContaining({ value: 'Always', origin: 'declared' }));
    });

    it('an excluded file: read only, Misc only (no Build Action)', async () => {
        const io = fakeIo(project('<None Remove="data.json" />'));
        const { run } = fakeMsbuild(() => msbuildJson({ Compile: [item(at('Program.cs'))] }), io);
        const state = await service(io, run, null).evaluate();
        expect(state.itemType).toBeUndefined();
        expect(state.readOnly).toBe('{0} is not part of the project: include it in the project to set its properties.');
        expect(state.readOnlyArgs).toEqual(['data.json']);
    });

    it('an unreadable project file: read only', async () => {
        const io = fakeIo(project());
        io.text = undefined;
        const state = await service(io, async () => '').read();
        expect(state.readOnly).toBe('The project file {0} cannot be read.');
        expect(state.readOnlyArgs).toEqual(['App.csproj']);
    });

    it('a linked file (Link metadata, or outside the project folder) is marked as linked', async () => {
        const linked = path.resolve(dir, '..', 'Shared', 'Link.cs');
        const io = fakeIo(project('<Compile Include="..\\Shared\\Link.cs" Link="Link.cs" />'));
        const { run } = fakeMsbuild(() => msbuildJson({ Compile: [{ Identity: '..\\Shared\\Link.cs', FullPath: linked, Link: 'Link.cs' }] }), io);
        const state = await service(io, run, 'Compile', undefined, linked).evaluate();
        expect(state.linked).toBe(true);
        expect(state.itemType).toBe('Compile');
    });

    it('a value under a condition is flagged with its line', async () => {
        const io = fakeIo(project('<None Update="data.json">', '  <CopyToOutputDirectory Condition="\'$(Configuration)\' == \'Debug\'">Always</CopyToOutputDirectory>', '</None>'));
        const state = await service(io, async () => '').read();
        expect(state.metadata[0]).toEqual({ name: 'CopyToOutputDirectory', value: 'Always', origin: 'declared', conditioned: true, line: 6 });
    });

    it('a value under a condition that does not hold for the evaluation (another framework or configuration) shows MSBuild\'s value, not the declared one', async () => {
        const io = fakeIo(project('<None Update="data.json" Condition="\'$(TargetFramework)\' == \'net8.0\'">', '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>', '</None>'));
        const { run } = fakeMsbuild(() => msbuildJson({ None: [item(data)] }), io);
        const state = await service(io, run, 'None').evaluate();
        expect(state.metadata[0]).toMatchObject({ name: 'CopyToOutputDirectory', value: '', origin: 'declared', conditioned: true });
    });

    it('drops an evaluation that started before a change (it read an older project file)', async () => {
        const io = fakeIo(project());
        let answer!: (output: string) => void;
        const files = service(io, () => new Promise(resolve => { answer = resolve; }));
        const evaluating = files.evaluate();
        await new Promise(resolve => setTimeout(resolve, 0)); // deliberate: lets the mocked run start before the next step (no timer, no I/O); the assertion after it awaits its own promise
        files.invalidate();
        answer(msbuildJson({ Content: [item(data)] }));
        const state = await evaluating;
        expect(state.evaluation).toBe('pending');
        expect(state.itemType).toBe('None');
    });
});

describe('FilePropertiesService writes', () => {
    /** MSBuild that sees the Update items' CopyToOutputDirectory of the file (and a Web SDK default for appsettings) */
    const sdk = (sdkCopy = '') => (text: string) => {
        const declared = /<None Update="data.json"[^]*?<CopyToOutputDirectory>(\w+)</.exec(text)?.[1];
        return msbuildJson({ None: [item(data, { CopyToOutputDirectory: declared ?? sdkCopy })] });
    };

    it('a value: an Update item, then the project evaluates its items again', async () => {
        const io = fakeIo(project('<PackageReference Include="Serilog" />'));
        const { run } = fakeMsbuild(sdk(), io);
        const projectChanged = vi.fn(async () => undefined);
        const files = service(io, run, 'None', projectChanged);
        await files.evaluate();
        expect(await files.setMetadata('CopyToOutputDirectory', ' PreserveNewest ')).toEqual({ ok: true });
        expect(io.text).toContain('<None Update="data.json">\n      <CopyToOutputDirectory>PreserveNewest</CopyToOutputDirectory>\n    </None>');
        expect(projectChanged).toHaveBeenCalledTimes(1);
        expect((await files.read()).evaluation).toBe('pending');
    });

    it('an unsaved project file is edited in its editor: the items are evaluated again only after the save', async () => {
        const io = fakeIo(project());
        io.dirty = true;
        const projectChanged = vi.fn(async () => undefined);
        await service(io, fakeMsbuild(sdk(), io).run, 'None', projectChanged).setMetadata('Generator', 'ResXFileCodeGenerator');
        expect(io.writes).toHaveLength(1);
        expect(projectChanged).not.toHaveBeenCalled();
    });

    describe('back to the default', () => {
        it('nothing declared and the SDK gives the default: nothing to write', async () => {
            const io = fakeIo(project());
            const files = service(io, fakeMsbuild(sdk(), io).run);
            await files.evaluate();
            expect(await files.setMetadata('CopyToOutputDirectory', 'Never')).toEqual({ ok: true });
            expect(io.write).not.toHaveBeenCalled();
        });

        it('nothing declared and the SDK copies the file (appsettings.json in a web project): Never is written to win over it', async () => {
            const io = fakeIo(project());
            const files = service(io, fakeMsbuild(sdk('PreserveNewest'), io).run);
            await files.evaluate();
            await files.setMetadata('CopyToOutputDirectory', 'Never');
            expect(io.text).toContain('<CopyToOutputDirectory>Never</CopyToOutputDirectory>');
        });

        it('declared: taken out; MSBuild asked again, and Never written when the SDK value comes back', async () => {
            const io = fakeIo(project('<None Update="data.json">', '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>', '</None>'));
            const { run, calls } = fakeMsbuild(sdk('PreserveNewest'), io);
            const files = service(io, run);
            await files.evaluate();
            await files.setMetadata('CopyToOutputDirectory', '');
            expect(calls).toHaveLength(2);
            expect(io.writes).toHaveLength(2);
            expect(io.writes[0]).not.toContain('CopyToOutputDirectory');
            expect(io.text).toContain('<CopyToOutputDirectory>Never</CopyToOutputDirectory>');
        });

        it('declared and nothing comes back: only taken out', async () => {
            const io = fakeIo(project('<None Update="data.json">', '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>', '</None>'));
            const { run, calls } = fakeMsbuild(sdk(), io);
            const files = service(io, run);
            await files.evaluate();
            await files.setMetadata('CopyToOutputDirectory', 'Never');
            expect(calls).toHaveLength(2);
            expect(io.text).toBe(project());
        });

        it('declared in an unsaved project file: taken out, no evaluation of the disk\'s older text', async () => {
            const io = fakeIo(project('<None Update="data.json">', '  <CopyToOutputDirectory>Always</CopyToOutputDirectory>', '</None>'));
            const { run, calls } = fakeMsbuild(sdk('PreserveNewest'), io);
            const files = service(io, run);
            await files.evaluate();
            io.dirty = true;
            await files.setMetadata('CopyToOutputDirectory', 'Never');
            expect(calls).toHaveLength(1);
            expect(io.text).toBe(project());
        });
    });

    it('refuses metadata it does not show, and a file the project does not contain', async () => {
        const io = fakeIo(project());
        expect(await service(io, async () => '').setMetadata('Link', 'x')).toEqual({ ok: false, message: '{0} cannot be set here.', messageArgs: ['Link'] });
        expect(await service(io, async () => '', null).setMetadata('Generator', 'x'))
            .toEqual({ ok: false, message: '{0} is not part of the project: include it in the project to set its properties.', messageArgs: ['data.json'] });
        expect(await service(io, async () => '', null).setItemType('Content')).toEqual(expect.objectContaining({ ok: false }));
        expect(io.write).not.toHaveBeenCalled();
    });

    it('a project file that changed between reading and writing: "changed while saving"', async () => {
        const io = fakeIo(project());
        io.failWith = new ChangedWhileSavingError(projectPath);
        expect(await service(io, async () => '').setMetadata('Generator', 'G'))
            .toEqual({ ok: false, message: '{0} changed while saving. Try again.', messageArgs: ['App.csproj'] });
    });

    it('other write errors are thrown to the tab', async () => {
        const io = fakeIo(project());
        io.failWith = new Error('disk full');
        await expect(service(io, async () => '').setMetadata('Generator', 'G')).rejects.toThrow('disk full');
    });

    it('writes one after the other, each on the text the previous one wrote', async () => {
        const io = fakeIo(project());
        const files = service(io, async () => '');
        await Promise.all([files.setMetadata('Generator', 'G'), files.setMetadata('CustomToolNamespace', 'Ns'), files.setItemType('Content')]);
        expect(io.writes).toHaveLength(3);
        expect(io.text).toContain('<Generator>G</Generator>');
        expect(io.text).toContain('<CustomToolNamespace>Ns</CustomToolNamespace>');
    });

    it('a failed write does not stop the next one', async () => {
        const io = fakeIo(project());
        io.write.mockRejectedValueOnce(new Error('locked'));
        const files = service(io, async () => '');
        const first = files.setMetadata('Generator', 'G');
        const second = files.setMetadata('CustomToolNamespace', 'Ns');
        await expect(first).rejects.toThrow('locked');
        expect(await second).toEqual({ ok: true });
    });

    describe('Build Action', () => {
        it('moves a globbed file: Remove of the old type and Include of the new one', async () => {
            const io = fakeIo(project());
            const old = at('Old.cs');
            const { run } = fakeMsbuild(() => msbuildJson({ Compile: [item(old)] }), io);
            const files = service(io, run, 'Compile', undefined, old);
            await files.evaluate();
            expect(await files.setItemType(' None ')).toEqual({ ok: true });
            expect(io.text).toContain('  <ItemGroup>\n    <Compile Remove="Old.cs" />\n    <None Include="Old.cs" />\n  </ItemGroup>\n');
        });

        it('a type MSBuild already lists the file under: no Include', async () => {
            const io = fakeIo(project());
            const { run } = fakeMsbuild(() => msbuildJson({ None: [item(data)], Content: [item(data)] }), io);
            const files = service(io, run);
            await files.evaluate();
            await files.setItemType('None');
            expect(io.text).toContain('  <ItemGroup>\n    <Content Remove="data.json" />\n  </ItemGroup>\n');
        });

        it('right after a change, before the tab asked MSBuild again: the next write is on the new item type', async () => {
            const io = fakeIo(project());
            // The glob gives None; a Content or EmbeddedResource Include in the project file moves the file there
            const typeOf = (text: string) => /<(Content|EmbeddedResource) Include="data.json"/.exec(text)?.[1] ?? 'None';
            const { run } = fakeMsbuild(text => msbuildJson({ [typeOf(text)]: [item(data)] }), io);
            const files = service(io, run);
            await files.evaluate();
            expect(await files.setItemType('Content')).toEqual({ ok: true });
            expect(await files.setMetadata('CopyToOutputDirectory', 'PreserveNewest')).toEqual({ ok: true });
            expect(io.text).not.toContain('<None Update=');
            expect(io.text).toContain('<Content Include="data.json">\n      <CopyToOutputDirectory>PreserveNewest</CopyToOutputDirectory>\n    </Content>');
            expect(await files.setItemType('EmbeddedResource')).toEqual({ ok: true });
            expect(io.text).not.toContain('<Content Include=');
            expect(io.text).toContain('<EmbeddedResource Include="data.json">');
        });

        it('the same type, or an invalid name: no write', async () => {
            const io = fakeIo(project());
            const files = service(io, async () => '');
            expect(await files.setItemType('None')).toEqual({ ok: true });
            expect(await files.setItemType('Not a type')).toEqual({ ok: false, message: '{0} is not a valid Build Action.', messageArgs: ['Not a type'] });
            expect(await files.setItemType('<Compile>')).toEqual(expect.objectContaining({ ok: false }));
            expect(io.write).not.toHaveBeenCalled();
        });

        it('a file whose item is included under a condition is left alone: refused, with the line', async () => {
            const io = fakeIo(project('<None Include="data.json" Condition="\'$(Configuration)\' == \'Debug\'" />'));
            const { run } = fakeMsbuild(() => msbuildJson({ None: [item(data)] }), io);
            const files = service(io, run);
            await files.evaluate();
            expect(await files.setItemType('Content')).toEqual({
                ok: false, message: '{0} is included under a condition in the project file: change its Build Action there.', messageArgs: ['data.json'], line: 5,
            });
            expect(io.write).not.toHaveBeenCalled();
        });
    });
});
