// F5 builds the startup project first (the StartupPreBuild task in tasks.json): with the build options, like every build we start
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const settings: Record<string, unknown> = {};
vi.mock('vscode', () => ({
    workspace: { getConfiguration: (section: string) => ({ get: (key: string, fallback: unknown) => settings[`${section}.${key}`] ?? fallback }) },
    window: { showErrorMessage: async () => undefined },
}));

import { updateTasksJson } from '../../../../../services/debug/launch/launchFiles';
import { STARTUP_PREBUILD_NO_DEBUG, X64_DEBUG_PROPERTIES } from '../../../../../services/debug/launch/x64Debug';

describe('StartupPreBuild in tasks.json', () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prebuild-')); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); for (const key of Object.keys(settings)) { delete settings[key]; } });

    const prebuildArgs = async () => {
        const file = path.join(dir, 'tasks.json');
        await updateTasksJson(file, '/repo/App/App.csproj', 'Debug');
        return (JSON.parse(fs.readFileSync(file, 'utf8')).tasks as { label: string; args: string[] }[]).find(task => task.label === 'StartupPreBuild')!.args;
    };

    it('gets the build options', async () => {
        settings['shinobi.build.maxCpuCount'] = 4;
        settings['shinobi.build.reuseNodes'] = false;
        const args = await prebuildArgs();
        expect(args).toEqual(expect.arrayContaining(['-maxCpuCount:4', '-nodeReuse:false']));
    });

    it('has none with the defaults', async () => {
        expect((await prebuildArgs()).some(arg => /^-(maxCpuCount|nodeReuse)/.test(arg))).toBe(false);
    });

    // #134: F5 builds an app the SDK makes x86 by itself for x64 (its own folder); Ctrl+F5 keeps the normal build
    describe('with the F5 build for x64', () => {
        const tasks = () => JSON.parse(fs.readFileSync(path.join(dir, 'tasks.json'), 'utf8')).tasks as { label: string; args: string[] }[];

        it('StartupPreBuild builds for x64, a second task builds as before for Ctrl+F5', async () => {
            await updateTasksJson(path.join(dir, 'tasks.json'), 'App/App.csproj', 'Debug', 'net48', undefined, X64_DEBUG_PROPERTIES);
            const prebuild = tasks().find(task => task.label === 'StartupPreBuild')!;
            const normal = tasks().find(task => task.label === STARTUP_PREBUILD_NO_DEBUG)!;
            expect(prebuild.args).toEqual(expect.arrayContaining(['build', 'App/App.csproj', '--framework', 'net48', ...X64_DEBUG_PROPERTIES]));
            expect(normal.args).toEqual(prebuild.args.filter(arg => !X64_DEBUG_PROPERTIES.includes(arg)));
            expect(normal.args).not.toEqual(expect.arrayContaining([...X64_DEBUG_PROPERTIES]));
        });

        it('the second task goes when the startup project no longer needs it', async () => {
            await updateTasksJson(path.join(dir, 'tasks.json'), 'App/App.csproj', 'Debug', 'net48', undefined, X64_DEBUG_PROPERTIES);
            await updateTasksJson(path.join(dir, 'tasks.json'), 'App/App.csproj', 'Debug', 'net48');
            expect(tasks().map(task => task.label)).toEqual(['StartupPreBuild']);
            expect(tasks()[0].args).not.toEqual(expect.arrayContaining([...X64_DEBUG_PROPERTIES]));
        });
    });
});
