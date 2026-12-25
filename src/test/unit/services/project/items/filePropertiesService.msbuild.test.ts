vi.mock('vscode', () => ({ workspace: { textDocuments: [] }, window: {}, commands: { executeCommand: vi.fn() } }));

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FilePropertiesService, evaluateFile } from '../../../../../services/project/items/filePropertiesService';
import type { PropertiesIo } from '../../../../../services/project/properties/projectPropertiesService';

/** The writes of the file Properties tab checked against real MSBuild: what it evaluates after them, not just the text */
const withDotnet = spawnSync('dotnet', ['--version']).status === 0 ? test : test.skip;
const TIMEOUT = 180000;

const sdkProject = (sdk = 'Microsoft.NET.Sdk', body = '') => `<Project Sdk="${sdk}">

  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
  </PropertyGroup>
${body}
</Project>
`;

describe('file Properties against real MSBuild', () => {
    let root: string;
    let dir: string;
    let projectPath: string;
    const at = (...parts: string[]) => path.join(dir, ...parts);
    const read = () => fs.readFileSync(projectPath, 'utf8');
    const io: PropertiesIo = {
        read: async file => fs.promises.readFile(file, 'utf8'),
        readSync: file => fs.readFileSync(file, 'utf8'),
        exists: file => fs.existsSync(file),
        isDirty: () => false,
        write: async (file, _before, after) => fs.promises.writeFile(file, after),
        query: async () => undefined,
        configuration: () => 'Debug',
    };

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'file-properties-')));
        dir = path.join(root, 'App');
        fs.mkdirSync(dir);
        projectPath = path.join(dir, 'App.csproj');
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    const setUp = (project: string, files: string[]) => {
        fs.writeFileSync(projectPath, project);
        for (const file of files) {
            fs.mkdirSync(path.dirname(at(file)), { recursive: true });
            fs.writeFileSync(at(file), '');
        }
    };
    const open = async (file: string) => {
        const service = new FilePropertiesService(projectPath, at(file), io, undefined, () => undefined);
        await service.evaluate();
        return service;
    };
    const typesOf = async (file: string) => [...(await evaluateFile(projectPath, at(file), 'Debug'))!.types.keys()].sort();
    const metadataOf = async (file: string, itemType: string) => (await evaluateFile(projectPath, at(file), 'Debug'))!.types.get(itemType)!;

    withDotnet('Copy to Output Directory on a globbed file: an Update item MSBuild applies, and back to Do not copy leaves the project file as it was', async () => {
        setUp(sdkProject(), ['Program.cs', 'Sub/data.json']);
        const before = read();
        const service = await open('Sub/data.json');
        expect((await service.read()).itemType).toBe('None');
        expect(await service.setMetadata('CopyToOutputDirectory', 'PreserveNewest')).toEqual({ ok: true });
        expect(read()).toContain('<None Update="Sub\\data.json">');
        expect((await metadataOf('Sub/data.json', 'None')).CopyToOutputDirectory).toBe('PreserveNewest');
        await service.evaluate();
        expect(await service.setMetadata('CopyToOutputDirectory', 'Never')).toEqual({ ok: true });
        expect(read()).toBe(before);
    }, TIMEOUT);

    withDotnet('appsettings.json of a web project: the Web SDK copies it, Do not copy writes Never, which wins', async () => {
        setUp(sdkProject('Microsoft.NET.Sdk.Web'), ['Program.cs', 'appsettings.json']);
        const service = await open('appsettings.json');
        const state = await service.read();
        expect(state.itemType).toBe('Content');
        expect(state.metadata[0]).toEqual(expect.objectContaining({ value: 'PreserveNewest', origin: 'default' }));
        await service.setMetadata('CopyToOutputDirectory', 'Never');
        expect(read()).toContain('<Content Update="appsettings.json">');
        expect((await metadataOf('appsettings.json', 'Content')).CopyToOutputDirectory).toBe('Never');
        await service.evaluate();
        // Copy always, then Do not copy again: Never stays (taking it out would bring the SDK's PreserveNewest back)
        await service.setMetadata('CopyToOutputDirectory', 'Always');
        await service.evaluate();
        await service.setMetadata('CopyToOutputDirectory', 'Never');
        expect((await metadataOf('appsettings.json', 'Content')).CopyToOutputDirectory).toBe('Never');
    }, TIMEOUT);

    withDotnet('Build Action of a .cs file: Compile -> None -> Compile, MSBuild agrees at each step and the project file is as before', async () => {
        setUp(sdkProject(), ['Program.cs', 'Old.cs']);
        const before = read();
        const service = await open('Old.cs');
        expect(await service.setItemType('None')).toEqual({ ok: true });
        expect(await typesOf('Old.cs')).toEqual(['None']);
        await service.evaluate();
        expect(await service.setItemType('Compile')).toEqual({ ok: true });
        expect(await typesOf('Old.cs')).toEqual(['Compile']);
        expect(read()).toBe(before);
    }, TIMEOUT);

    withDotnet('Build Action of a .json file: None -> Content -> EmbeddedResource, the copy value moves along', async () => {
        setUp(sdkProject(), ['Program.cs', 'data.json']);
        const service = await open('data.json');
        await service.setMetadata('CopyToOutputDirectory', 'Always');
        await service.evaluate();
        await service.setItemType('Content');
        expect(await typesOf('data.json')).toEqual(['Content']);
        expect((await metadataOf('data.json', 'Content')).CopyToOutputDirectory).toBe('Always');
        await service.evaluate();
        await service.setItemType('EmbeddedResource');
        expect(await typesOf('data.json')).toEqual(['EmbeddedResource']);
        expect((await metadataOf('data.json', 'EmbeddedResource')).CopyToOutputDirectory).toBe('Always');
    }, TIMEOUT);

    withDotnet('a linked file keeps its Link through a Build Action change', async () => {
        fs.mkdirSync(path.join(root, 'Shared'));
        fs.writeFileSync(path.join(root, 'Shared', 'Link.cs'), '');
        setUp(sdkProject('Microsoft.NET.Sdk', '\n  <ItemGroup>\n    <Compile Include="..\\Shared\\Link.cs" Link="Common\\Link.cs" />\n  </ItemGroup>\n'), ['Program.cs']);
        const linked = path.join(root, 'Shared', 'Link.cs');
        const service = new FilePropertiesService(projectPath, linked, io, undefined, () => undefined);
        await service.evaluate();
        expect((await service.read()).linked).toBe(true);
        await service.setItemType('None');
        const evaluation = (await evaluateFile(projectPath, linked, 'Debug'))!;
        expect([...evaluation.types.keys()]).toEqual(['None']);
        expect(evaluation.types.get('None')!.Link).toBe('Common\\Link.cs');
    }, TIMEOUT);
    // WPF adds its Build Actions (Page, Resource, ...) only for Visual Studio (`BuildingInsideVisualStudio`), as Microsoft.WinFX.targets
    // has it: the evaluation asks as Visual Studio does, or the list lacked them
    withDotnet('a WPF project offers its Build Actions (Page, ApplicationDefinition, Resource)', async () => {
        setUp(`<Project Sdk="Microsoft.NET.Sdk">

  <PropertyGroup>
    <OutputType>WinExe</OutputType>
    <TargetFramework>net8.0-windows</TargetFramework>
    <UseWPF>true</UseWPF>
    <EnableWindowsTargeting>true</EnableWindowsTargeting>
  </PropertyGroup>

</Project>
`, ['MainWindow.xaml']);
        const evaluation = await evaluateFile(projectPath, at('MainWindow.xaml'), 'Debug');
        expect(evaluation!.types.has('Page')).toBe(true);
        expect(evaluation!.available).toEqual(expect.arrayContaining(['Page', 'ApplicationDefinition', 'Resource']));
    }, TIMEOUT);
});
