const mockDocuments = vi.hoisted((): { uri: { fsPath: string }; isDirty?: boolean; getText(): string; positionAt(offset: number): unknown }[] => ([]));
const mockApplyEdit = vi.fn(async (_edit: unknown) => true);

vi.mock('vscode', () => {
    class Position {
        constructor(public line: number, public character: number) { }
    }
    class Range {
        constructor(public start: Position, public end: Position) { }
    }
    class WorkspaceEdit {
        replacements: { uri: { fsPath: string }; range: Range; text: string }[] = [];
        replace(uri: { fsPath: string }, range: Range, text: string) { this.replacements.push({ uri, range, text }); }
    }
    return {
        Position, Range, WorkspaceEdit,
        workspace: { textDocuments: mockDocuments, applyEdit: (edit: unknown) => mockApplyEdit(edit) },
        window: {},
        commands: { executeCommand: vi.fn() },
    };
});

import { afterEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as path from 'path';
import { waitFor } from '@testing-library/react';
import * as launchSettingsEdit from '../../../../../parsers/launchSettingsEdit';
import { ChangedWhileSavingError, ProjectPropertiesService, PropertiesIo, vscodeIo } from '../../../../../services/project/properties/projectPropertiesService';

const projectPath = path.resolve('/repo/App/App.csproj');
const propsPath = path.resolve('/repo/Directory.Build.props');
const targetsPath = path.resolve('/repo/Directory.Build.targets');
const launchPath = path.resolve('/repo/App/Properties/launchSettings.json');

function io(files: Record<string, string>, evaluated?: Record<string, string>): PropertiesIo & { written: Record<string, string>; dirty: Set<string> } {
    const written: Record<string, string> = {};
    const dirty = new Set<string>();
    return {
        written,
        dirty,
        isDirty: file => dirty.has(path.normalize(file)),
        read: async file => files[path.normalize(file)] ?? (() => { throw new Error('ENOENT'); })(),
        readSync: file => files[path.normalize(file)],
        exists: file => files[path.normalize(file)] !== undefined,
        write: async (file, _before, after) => { written[path.normalize(file)] = after; files[path.normalize(file)] = after; },
        query: async () => evaluated,
        configuration: () => 'Debug',
    };
}

const project = `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n`;

const launchSettings = JSON.stringify({
    profiles: {
        App: { commandName: 'Project', applicationUrl: 'http://localhost:5000' },
        IIS: { commandName: 'IISExpress' },
    },
}, null, 2);

describe('ProjectPropertiesService', () => {
    it('reads declared values before MSBuild answers, undeclared ones not verified', async () => {
        const service = new ProjectPropertiesService(projectPath, io({ [projectPath]: project }));
        const state = await service.read();
        expect(state.properties.find(p => p.tag === 'Nullable')).toMatchObject({ origin: 'declared', value: 'enable', editable: true });
        expect(state.properties.find(p => p.tag === 'LangVersion')).toMatchObject({ origin: 'unknown', editable: false });
        expect(state.evaluation).toBe('pending');
        expect(state).toMatchObject({ projectName: 'App', projectPath, configuration: 'Debug', frameworks: ['net8.0'], framework: 'net8.0', profiles: [] });
    });

    it('marks a value from the nearest Directory.Build.props as inherited before MSBuild answers', async () => {
        const service = new ProjectPropertiesService(projectPath, io({ [projectPath]: project, [propsPath]: '<Project><PropertyGroup><Authors>Contoso</Authors></PropertyGroup></Project>' }));
        const authors = (await service.read()).properties.find(p => p.tag === 'Authors');
        expect(authors).toMatchObject({ origin: 'inherited', value: 'Contoso', inheritedFrom: { file: propsPath, line: 0 } });
    });

    it('unlocks an undeclared default once MSBuild answers', async () => {
        const service = new ProjectPropertiesService(projectPath, io({ [projectPath]: project }, { LangVersion: '12.0', DirectoryBuildPropsPath: '', DirectoryBuildTargetsPath: '' }));
        const state = await service.evaluate();
        expect(state.evaluation).toBe('done');
        expect(state.properties.find(p => p.tag === 'LangVersion')).toMatchObject({ origin: 'default', editable: true });
    });

    it('says the evaluation failed and keeps undeclared fields locked', async () => {
        const service = new ProjectPropertiesService(projectPath, io({ [projectPath]: project }, undefined));
        const state = await service.evaluate();
        expect(state.evaluation).toBe('failed');
        expect(state.properties.find(p => p.tag === 'LangVersion')).toMatchObject({ editable: false });
    });

    it('marks a value Directory.Build.targets sets as overridden, from the targets file MSBuild reports', async () => {
        const files = io({ [projectPath]: project, [targetsPath]: '<Project><PropertyGroup><Nullable>disable</Nullable></PropertyGroup></Project>' },
            { Nullable: 'disable', DirectoryBuildPropsPath: '', DirectoryBuildTargetsPath: targetsPath });
        const service = new ProjectPropertiesService(projectPath, files);
        const state = await service.evaluate();
        expect(state.properties.find(p => p.tag === 'Nullable')).toMatchObject({ origin: 'overridden', editable: false, overriddenBy: { file: targetsPath, line: 0 } });
        expect(service.originFiles()).toContain(targetsPath);
        expect(await service.setProperty('Nullable', 'warnings')).toMatchObject({ ok: false });
    });

    it('lists the files it read for origins, also those reached through imports', async () => {
        const shared = path.resolve('/repo/build/shared.props');
        const service = new ProjectPropertiesService(projectPath, io({
            [projectPath]: project,
            [propsPath]: '<Project><Import Project="build/shared.props" /></Project>',
            [shared]: '<Project><PropertyGroup><Authors>Contoso</Authors></PropertyGroup></Project>',
        }));
        const authors = (await service.read()).properties.find(p => p.tag === 'Authors');
        expect(authors).toMatchObject({ origin: 'inherited', inheritedFrom: { file: shared } });
        expect(service.originFiles()).toEqual(expect.arrayContaining([propsPath, shared]));
    });

    it('writes a declared property as a one-line change', async () => {
        const files = io({ [projectPath]: project });
        const service = new ProjectPropertiesService(projectPath, files);
        expect(await service.setProperty('Nullable', 'disable')).toEqual({ ok: true });
        expect(files.written[projectPath]).toBe(project.replace('<Nullable>enable</Nullable>', '<Nullable>disable</Nullable>'));
    });

    it('refuses to write an inherited property, but overrides it on request', async () => {
        const files = io({ [projectPath]: project, [propsPath]: '<Project><PropertyGroup><Authors>Contoso</Authors></PropertyGroup></Project>' });
        const service = new ProjectPropertiesService(projectPath, files);
        await service.read();
        expect(await service.setProperty('Authors', 'Me')).toMatchObject({ ok: false });
        expect(files.written[projectPath]).toBeUndefined();
        expect(await service.overrideProperty('Authors', 'Contoso')).toEqual({ ok: true });
        expect(files.written[projectPath]).toContain('<Authors>Contoso</Authors>');
    });

    it('refuses to override a property the project already sets', async () => {
        const files = io({ [projectPath]: project });
        expect(await new ProjectPropertiesService(projectPath, files).overrideProperty('Nullable', 'disable'))
            .toEqual({ ok: false, message: '{0} is already set in this project.', messageArgs: ['Nullable'] });
        expect(files.written[projectPath]).toBeUndefined();
    });

    it('says why a conditioned value is not written', async () => {
        const conditioned = project.replace('<Nullable>enable</Nullable>', `<Nullable Condition="'$(Configuration)' == 'Debug'">enable</Nullable>`);
        const files = io({ [projectPath]: conditioned });
        expect(await new ProjectPropertiesService(projectPath, files).clearProperty('Nullable'))
            .toMatchObject({ ok: false, message: 'The value is set under a condition ({0}). Edit the project file.', messageArgs: [`'$(Configuration)' == 'Debug'`] });
    });

    it('clears a declared property and drops the evaluation', async () => {
        const files = io({ [projectPath]: project }, {});
        const query = vi.spyOn(files, 'query');
        const service = new ProjectPropertiesService(projectPath, files);
        await service.evaluate();
        expect(await service.clearProperty('Nullable')).toEqual({ ok: true });
        expect(files.written[projectPath]).not.toContain('Nullable');
        expect((await service.read()).evaluation).toBe('pending');
        await service.evaluate();
        expect(query).toHaveBeenCalledTimes(2);
    });

    it('switches TargetFramework to TargetFrameworks in one write', async () => {
        const files = io({ [projectPath]: project });
        await new ProjectPropertiesService(projectPath, files).setProperty('TargetFrameworks', 'net8.0;net10.0');
        expect(files.written[projectPath]).toContain('<TargetFrameworks>net8.0;net10.0</TargetFrameworks>');
        expect(files.written[projectPath]).not.toContain('<TargetFramework>');
    });

    it('refuses to clear the target framework', async () => {
        const files = io({ [projectPath]: project });
        expect(await new ProjectPropertiesService(projectPath, files).clearProperty('TargetFrameworks')).toMatchObject({ ok: false });
    });

    it('evaluates a multi-targeted project for the chosen framework', async () => {
        const multi = project.replace('<TargetFramework>net8.0</TargetFramework>', '<TargetFrameworks>net8.0;net10.0</TargetFrameworks>');
        const files = io({ [projectPath]: multi }, {});
        const query = vi.spyOn(files, 'query');
        const service = new ProjectPropertiesService(projectPath, files);
        expect((await service.read()).frameworks).toEqual(['net8.0', 'net10.0']);
        await service.selectFramework('net10.0');
        expect(query).toHaveBeenLastCalledWith(projectPath, expect.objectContaining({ framework: 'net10.0', configuration: 'Debug' }));
        expect((await service.read()).framework).toBe('net10.0');
    });

    describe('launch profiles', () => {
        it('lists the profiles of Properties/launchSettings.json, runnable or not', async () => {
            const state = await new ProjectPropertiesService(projectPath, io({ [projectPath]: project, [launchPath]: launchSettings })).read();
            expect(state.profiles).toEqual([
                { name: 'App', runnable: true, fields: expect.objectContaining({ commandName: 'Project', applicationUrl: 'http://localhost:5000' }) },
                { name: 'IIS', runnable: false, fields: expect.objectContaining({ commandName: 'IISExpress' }) },
            ]);
            expect(state.profilesError).toBeUndefined();
            expect(state.launchSettingsPath).toBe(launchPath);
        });

        it('an Executable profile with its program is one F5 starts; without executablePath it is not', async () => {
            const settings = JSON.stringify({ profiles: { Tool: { commandName: 'Executable', executablePath: 'dotnet' }, Empty: { commandName: 'Executable' } } });
            const state = await new ProjectPropertiesService(projectPath, io({ [projectPath]: project, [launchPath]: settings })).read();
            expect(state.profiles.map(profile => [profile.name, profile.runnable])).toEqual([['Tool', true], ['Empty', false]]);
        });

        it('says why an unreadable launchSettings.json shows no profiles, and refuses to edit it', async () => {
            const files = io({ [projectPath]: project, [launchPath]: '{ "profiles": [] }' });
            const service = new ProjectPropertiesService(projectPath, files);
            expect(await service.read()).toMatchObject({ profilesError: 'launchSettings.json cannot be read: "profiles" is not an object.' });
            expect(await service.addProfile('New')).toMatchObject({ ok: false, message: 'launchSettings.json cannot be read: "profiles" is not an object.' });
            expect(files.written[launchPath]).toBeUndefined();
        });

        it('says at which line a launchSettings.json with a syntax error breaks, as a message key and its arguments', async () => {
            const service = new ProjectPropertiesService(projectPath, io({ [projectPath]: project, [launchPath]: '{\n  "profiles": {\n    "p": ' }));
            expect(await service.read()).toMatchObject({ profilesError: 'launchSettings.json cannot be read: a syntax error at line {0}.', profilesErrorArgs: ['3'] });
        });

        it('creates launchSettings.json for the first profile', async () => {
            const files = io({ [projectPath]: project });
            expect(await new ProjectPropertiesService(projectPath, files).addProfile('App')).toEqual({ ok: true });
            expect(JSON.parse(files.written[launchPath].replace(/^﻿/, '')).profiles).toEqual({ App: expect.objectContaining({ commandName: 'Project' }) });
        });

        it('refuses a profile name that is taken (any case) or empty', async () => {
            const files = io({ [projectPath]: project, [launchPath]: launchSettings });
            const service = new ProjectPropertiesService(projectPath, files);
            expect(await service.addProfile('app')).toEqual({ ok: false, message: 'A profile named {0} already exists.', messageArgs: ['app'] });
            expect(await service.duplicateProfile('App', 'IIS')).toMatchObject({ ok: false, messageArgs: ['IIS'] });
            expect(await service.renameProfile('App', 'iis')).toMatchObject({ ok: false, messageArgs: ['iis'] });
            expect(await service.addProfile('  ')).toEqual({ ok: false, message: 'Enter a profile name.' });
            expect(files.written[launchPath]).toBeUndefined();
        });

        it('renames, duplicates and deletes a profile', async () => {
            const files = io({ [projectPath]: project, [launchPath]: launchSettings });
            const service = new ProjectPropertiesService(projectPath, files);
            expect(await service.renameProfile('App', 'Web')).toEqual({ ok: true });
            expect(await service.duplicateProfile('Web', 'Web 2')).toEqual({ ok: true });
            expect(await service.deleteProfile('IIS')).toEqual({ ok: true });
            const profiles = JSON.parse(files.written[launchPath]).profiles;
            expect(Object.keys(profiles)).toEqual(['Web', 'Web 2']);
            expect(profiles['Web 2']).toMatchObject({ applicationUrl: 'http://localhost:5000' });
        });

        it('sets the fields of a profile, dropping those left out', async () => {
            const files = io({ [projectPath]: project, [launchPath]: launchSettings });
            const service = new ProjectPropertiesService(projectPath, files);
            expect(await service.setProfileFields('App', { commandName: 'Project', commandLineArgs: '--verbose', launchBrowser: true, dotnetRunMessages: true, environmentVariables: { A: '1' } })).toEqual({ ok: true });
            const app = JSON.parse(files.written[launchPath]).profiles.App;
            expect(app).toMatchObject({ commandName: 'Project', commandLineArgs: '--verbose', launchBrowser: true, environmentVariables: { A: '1' } });
            expect(app.applicationUrl).toBeUndefined();
        });

        it('answers when the profile is gone', async () => {
            const files = io({ [projectPath]: project, [launchPath]: launchSettings });
            expect(await new ProjectPropertiesService(projectPath, files).deleteProfile('Gone'))
                .toEqual({ ok: false, message: 'There is no profile named {0}.', messageArgs: ['Gone'] });
        });
    });

    describe('build events', () => {
        const withPostBuild = project.replace('</Project>', '\n  <Target Name="PostBuild" AfterTargets="PostBuildEvent">\n    <Exec Command="echo old" />\n  </Target>\n</Project>');

        it('reads the pre-build and post-build events into the state', async () => {
            const state = await new ProjectPropertiesService(projectPath, io({ [projectPath]: withPostBuild })).read();
            expect(state.buildEvents).toEqual({ pre: { command: '', form: 'none' }, post: { command: 'echo old', form: 'target', line: 6 } });
        });

        it("writes a new post-build event as Visual Studio's target", async () => {
            const files = io({ [projectPath]: project });
            expect(await new ProjectPropertiesService(projectPath, files).setBuildEvent('post', 'echo shinobi-post-build')).toEqual({ ok: true });
            expect(files.written[projectPath]).toContain('  <Target Name="PostBuild" AfterTargets="PostBuildEvent">\n    <Exec Command="echo shinobi-post-build" />\n  </Target>\n</Project>');
        });

        it('an empty event removes the target', async () => {
            const files = io({ [projectPath]: withPostBuild });
            expect(await new ProjectPropertiesService(projectPath, files).setBuildEvent('post', '')).toEqual({ ok: true });
            expect(files.written[projectPath]).toBe(project);
        });

        it('refuses a conditioned event with its condition and line', async () => {
            const conditioned = withPostBuild.replace('AfterTargets="PostBuildEvent"', `AfterTargets="PostBuildEvent" Condition="'$(OS)' == 'Windows_NT'"`);
            const files = io({ [projectPath]: conditioned });
            expect(await new ProjectPropertiesService(projectPath, files).setBuildEvent('post', 'echo x'))
                .toEqual({ ok: false, message: 'The build event runs under a condition ({0}). Edit the project file.', messageArgs: ["'$(OS)' == 'Windows_NT'"], line: 6 });
            expect(files.written[projectPath]).toBeUndefined();
        });

        it('refuses a target it cannot represent', async () => {
            const two = withPostBuild.replace('<Exec Command="echo old" />', '<Exec Command="echo a" />\n    <Exec Command="echo b" />');
            const files = io({ [projectPath]: two });
            expect(await new ProjectPropertiesService(projectPath, files).setBuildEvent('post', ''))
                .toEqual({ ok: false, message: 'The build event is more than one command line in the project file. Edit the project file.', line: 6 });
        });
    });
});

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(r => { resolve = r; });
    return { promise, resolve };
}

describe('ProjectPropertiesService, concurrency and stale state', () => {
    it('serializes writes: two quick changes both land', async () => {
        const files = io({ [projectPath]: project });
        const service = new ProjectPropertiesService(projectPath, files);
        expect(await Promise.all([service.setProperty('Nullable', 'disable'), service.setProperty('TargetFrameworks', 'net10.0')])).toEqual([{ ok: true }, { ok: true }]);
        expect(files.written[projectPath]).toContain('<Nullable>disable</Nullable>');
        expect(files.written[projectPath]).toContain('<TargetFramework>net10.0</TargetFramework>');
    });

    it('a default set right after another write (MSBuild not asked again yet) waits for its answer instead of being refused', async () => {
        const files = io({ [projectPath]: project }, { LangVersion: '12.0', DirectoryBuildPropsPath: '', DirectoryBuildTargetsPath: '' });
        const service = new ProjectPropertiesService(projectPath, files);
        await service.evaluate();
        // The page still shows LangVersion editable (the state of the write before has not arrived)
        expect(await Promise.all([service.setProperty('Nullable', 'disable'), service.setProperty('LangVersion', 'latest')])).toEqual([{ ok: true }, { ok: true }]);
        expect(files.written[projectPath]).toContain('<Nullable>disable</Nullable>');
        expect(files.written[projectPath]).toContain('<LangVersion>latest</LangVersion>');
    });

    it('a not verified value is still refused when MSBuild cannot answer', async () => {
        const files = io({ [projectPath]: project }, undefined);
        const service = new ProjectPropertiesService(projectPath, files);
        expect(await service.setProperty('LangVersion', 'latest')).toMatchObject({ ok: false });
        expect(files.written[projectPath]).toBeUndefined();
    });

    it('serializes profile writes: two quick additions both land', async () => {
        const files = io({ [projectPath]: project });
        const service = new ProjectPropertiesService(projectPath, files);
        await Promise.all([service.addProfile('A'), service.addProfile('B')]);
        expect(Object.keys(JSON.parse(files.written[launchPath].replace(/^﻿/, '')).profiles)).toEqual(['A', 'B']);
    });

    it('refuses a write when the file changed between reading and writing', async () => {
        const files = io({ [projectPath]: project });
        files.write = async () => { throw new ChangedWhileSavingError(projectPath); };
        expect(await new ProjectPropertiesService(projectPath, files).setProperty('Nullable', 'disable'))
            .toEqual({ ok: false, message: 'The project file changed while saving. Try again.' });
    });

    it('drops an evaluation that finishes after the files changed', async () => {
        const files = io({ [projectPath]: project });
        const answer = deferred<Record<string, string> | undefined>();
        const query = files.query = vi.fn(() => answer.promise);
        const service = new ProjectPropertiesService(projectPath, files);
        const evaluation = service.evaluate();
        await waitFor(() => expect(query).toHaveBeenCalled());
        service.invalidate();
        answer.resolve({ LangVersion: '12.0' });
        await evaluation;
        expect((await service.read()).evaluation).toBe('pending');
    });

    it('drops an evaluation that finishes after a write', async () => {
        const files = io({ [projectPath]: project });
        const answer = deferred<Record<string, string> | undefined>();
        const query = files.query = vi.fn(() => answer.promise);
        const service = new ProjectPropertiesService(projectPath, files);
        const evaluation = service.evaluate();
        await waitFor(() => expect(query).toHaveBeenCalled());
        expect(await service.setProperty('Nullable', 'disable')).toEqual({ ok: true });
        answer.resolve({ Nullable: 'enable' });
        await evaluation;
        expect((await service.read()).evaluation).toBe('pending');
    });

    it('shares a running evaluation instead of asking MSBuild twice', async () => {
        const files = io({ [projectPath]: project }, {});
        const query = vi.spyOn(files, 'query');
        const service = new ProjectPropertiesService(projectPath, files);
        const [first, second] = await Promise.all([service.evaluate(), service.evaluate()]);
        expect(query).toHaveBeenCalledTimes(1);
        expect(first.evaluation).toBe('done');
        expect(second.evaluation).toBe('done');
    });

    it('evaluates a project declaring TargetFrameworks for a framework, netstandard included', async () => {
        const multi = project.replace('<TargetFramework>net8.0</TargetFramework>', '<TargetFrameworks>net8.0;netstandard2.0;$(ExtraFramework)</TargetFrameworks>');
        const files = io({ [projectPath]: multi }, {});
        const query = vi.spyOn(files, 'query');
        const service = new ProjectPropertiesService(projectPath, files);
        const state = await service.evaluate();
        expect(state.frameworks).toEqual(['net8.0', 'netstandard2.0']);
        expect(query).toHaveBeenLastCalledWith(projectPath, expect.objectContaining({ framework: 'net8.0' }));
    });

    it('evaluates a single entry in TargetFrameworks for that framework', async () => {
        const single = project.replace('<TargetFramework>net8.0</TargetFramework>', '<TargetFrameworks>net8.0</TargetFrameworks>');
        const files = io({ [projectPath]: single }, {});
        const query = vi.spyOn(files, 'query');
        await new ProjectPropertiesService(projectPath, files).evaluate();
        expect(query).toHaveBeenLastCalledWith(projectPath, expect.objectContaining({ framework: 'net8.0' }));
    });

    it('says the evaluation is outdated while the open project file has unsaved changes, and keeps undeclared fields locked', async () => {
        const files = io({ [projectPath]: project }, { LangVersion: '12.0' });
        const query = vi.spyOn(files, 'query');
        const service = new ProjectPropertiesService(projectPath, files);
        await service.evaluate();
        files.dirty.add(projectPath);
        const state = await service.evaluate();
        expect(state.evaluation).toBe('outdated');
        expect(state.properties.find(p => p.tag === 'LangVersion')).toMatchObject({ origin: 'unknown', editable: false });
        expect(query).toHaveBeenCalledTimes(1);
        // Saved: the panel calls invalidate() and evaluate()
        files.dirty.clear();
        service.invalidate();
        expect((await service.evaluate()).evaluation).toBe('done');
        expect(query).toHaveBeenCalledTimes(2);
    });

    it('answers a state with the reason when the project file cannot be read', async () => {
        const files = io({});
        const query = vi.spyOn(files, 'query');
        const service = new ProjectPropertiesService(projectPath, files);
        expect(await service.read()).toMatchObject({ projectError: 'The project file cannot be read: {0}', projectErrorArgs: ['ENOENT'], properties: [], evaluation: 'failed' });
        expect((await service.evaluate()).projectError).toBeTruthy();
        expect((await service.selectFramework('net8.0')).projectError).toBeTruthy();
        expect(query).not.toHaveBeenCalled();
    });

    it('answers an unexpected error of a profile edit instead of throwing', async () => {
        const files = io({ [projectPath]: project, [launchPath]: launchSettings });
        vi.spyOn(launchSettingsEdit, 'applyLaunchSettingsEdit').mockImplementation(() => { throw new Error('boom'); });
        expect(await new ProjectPropertiesService(projectPath, files).deleteProfile('App'))
            .toEqual({ ok: false, message: 'launchSettings.json could not be written: {0}', messageArgs: ['boom'] });
        vi.restoreAllMocks();
    });

    it.each([
        ['rename', (service: ProjectPropertiesService) => service.renameProfile('p', 'q')],
        ['delete', (service: ProjectPropertiesService) => service.deleteProfile('p')],
        ['set fields', (service: ProjectPropertiesService) => service.setProfileFields('p', { commandName: 'Project', launchBrowser: false, dotnetRunMessages: true, environmentVariables: {} })],
    ])('%s in a malformed launchSettings.json says it cannot be read', async (_name, request) => {
        const files = io({ [projectPath]: project, [launchPath]: '{ "profiles": { "p": ' });
        expect(await request(new ProjectPropertiesService(projectPath, files)))
            .toEqual({ ok: false, message: 'launchSettings.json cannot be read: a syntax error at line {0}.', messageArgs: ['1'] });
    });
});

describe('vscodeIo', () => {
    afterEach(() => {
        mockDocuments.length = 0;
        vi.restoreAllMocks();
    });

    it('edits an open project file with one replace covering only the changed characters, and leaves it unsaved', async () => {
        const before = project;
        const after = project.replace('<Nullable>enable</Nullable>', '<Nullable>disable</Nullable>');
        mockDocuments.push({ uri: { fsPath: projectPath }, getText: () => before, positionAt: (offset: number) => ({ offset }) });
        const writeFile = vi.spyOn(fs.promises, 'writeFile').mockResolvedValue();
        mockApplyEdit.mockClear();

        await vscodeIo.write(projectPath, before, after);

        expect(mockApplyEdit).toHaveBeenCalledTimes(1);
        const edit = mockApplyEdit.mock.calls[0][0] as { replacements: { range: { start: { offset: number }; end: { offset: number } }; text: string }[] };
        expect(edit.replacements).toHaveLength(1);
        const { range, text } = edit.replacements[0];
        expect(before.slice(0, range.start.offset) + text + before.slice(range.end.offset)).toBe(after);
        expect(range.end.offset - range.start.offset).toBeLessThanOrEqual('enable'.length);
        expect(writeFile).not.toHaveBeenCalled();
    });

    it('refuses to edit an open document that changed since it was read', async () => {
        mockDocuments.push({ uri: { fsPath: projectPath }, getText: () => project + '<!-- typed -->', positionAt: (offset: number) => ({ offset }) });
        mockApplyEdit.mockClear();
        await expect(vscodeIo.write(projectPath, project, project.replace('enable', 'disable'))).rejects.toBeInstanceOf(ChangedWhileSavingError);
        expect(mockApplyEdit).not.toHaveBeenCalled();
    });

    it('edits an open CRLF document with offsets that count both line-break characters', async () => {
        const before = project.replace(/\n/g, '\r\n');
        const after = before.replace('<Nullable>enable</Nullable>', '<Nullable>disable</Nullable>');
        mockDocuments.push({ uri: { fsPath: projectPath }, getText: () => before, positionAt: (offset: number) => ({ offset }) });
        mockApplyEdit.mockClear();
        await vscodeIo.write(projectPath, before, after);
        const edit = mockApplyEdit.mock.calls[0][0] as { replacements: { range: { start: { offset: number }; end: { offset: number } }; text: string }[] };
        const { range, text } = edit.replacements[0];
        expect(before.slice(0, range.start.offset) + text + before.slice(range.end.offset)).toBe(after);
        expect(text).not.toMatch(/[\r\n]/);
    });

    it('reports an open document with unsaved changes as dirty', () => {
        mockDocuments.push({ uri: { fsPath: projectPath }, isDirty: true, getText: () => project, positionAt: () => undefined });
        expect(vscodeIo.isDirty(projectPath)).toBe(true);
        expect(vscodeIo.isDirty(launchPath)).toBe(false);
    });

    it('reads an open project file from its editor (unsaved edits included)', async () => {
        mockDocuments.push({ uri: { fsPath: projectPath }, getText: () => 'unsaved', positionAt: () => undefined });
        expect(await vscodeIo.read(projectPath)).toBe('unsaved');
        expect(vscodeIo.readSync(projectPath)).toBe('unsaved');
    });
});
