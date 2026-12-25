// A project in a folder with characters the console code page cannot show (Windows CI: code page 437 cannot show CJK):
// what `dotnet msbuild` prints through a pipe must come back exactly in our query functions
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { parseMsbuildItems } from '../../../../../services/project/items/projectItems';
import { runMsbuild } from '../../../../../services/project/items/projectItemsService';
import { queryProperties } from '../../../../../services/project/properties/msbuildProperties';
import { resolveTargetPath } from '../../../../../services/debug/launch/targetFramework';

const withDotnet = spawnSync('dotnet', ['--version']).status === 0 ? it : it.skip;

describe('non-ASCII project paths and values in dotnet output', () => {
    let root: string;
    let dir: string;
    let projectPath: string;
    beforeAll(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-cp-')));
        dir = path.join(root, 'Projekt-測試-ü');
        fs.mkdirSync(dir);
        projectPath = path.join(dir, 'Projekt-測試-ü.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework><Description>Beschreibung 測試 ü</Description></PropertyGroup></Project>');
        fs.writeFileSync(path.join(dir, 'Datei-ü.cs'), 'class A { }');
        fs.mkdirSync(path.join(dir, '測試'));
        fs.writeFileSync(path.join(dir, '測試', 'Klasse-測試.cs'), 'class B { }');
    });
    afterAll(() => { fs.rmSync(root, { recursive: true, force: true }); });

    withDotnet('the evaluated items keep their non-ASCII paths', async () => {
        const items = parseMsbuildItems(await runMsbuild(projectPath), dir);
        const files = JSON.stringify(items);
        expect(files).toContain('Datei-ü.cs');
        expect(files).toContain('Klasse-測試.cs');
        expect(files).not.toContain('�');
        expect(files).not.toContain('?');
    }, 120000);

    withDotnet('a property value and the target framework come back exactly', async () => {
        const properties = await queryProperties(projectPath, { tags: ['Description', 'TargetFramework', 'MSBuildProjectDirectory', 'MSBuildProjectName'] });
        expect(properties).toEqual({
            Description: 'Beschreibung 測試 ü',
            TargetFramework: 'net10.0',
            MSBuildProjectDirectory: dir,
            MSBuildProjectName: 'Projekt-測試-ü',
        });
    }, 120000);

    withDotnet('the target path (bare value on stdout) keeps the non-ASCII folder', async () => {
        const target = await resolveTargetPath(projectPath, 'Debug', 'net10.0');
        expect(target).toBe(path.join(dir, 'bin', 'Debug', 'net10.0', 'Projekt-測試-ü.dll'));
    }, 120000);
});
