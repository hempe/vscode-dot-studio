// F5 builds the startup project first (the StartupPreBuild task in tasks.json): with the build options, like every build we start
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const settings: Record<string, unknown> = {};
vi.mock('vscode', () => ({
    workspace: { getConfiguration: (section: string) => ({ get: (key: string, fallback: unknown) => settings[`${section}.${key}`] ?? fallback }) },
    window: { showErrorMessage: async () => undefined },
}), { virtual: true });

import { updateTasksJson } from '../../../../../services/debug/launch/launchFiles';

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
});
