// #64: Roslyn's solution/open adds the projects of what it opens and never removes any (probed 2026-12-19 with ms-dotnettools.csharp
// 11.10.7: after Contoso.slnx, the filter of Shop.Web and Shop.Core left Shop.Worker's file in its project context and its warning in
// Problems), and a restart reopens the C# extension's own solution: only a new window drops projects.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LanguageServerProjects, projectsOfSolutionFile, serverStart } from '../../../../services/shared/languageServerProjects';

const root = path.resolve('/repo');
const web = path.join(root, 'src/Shop.Web/Shop.Web.csproj');
const core = path.join(root, 'src/Shop.Core/Shop.Core.csproj');
const worker = path.join(root, 'src/Shop.Worker/Shop.Worker.csproj');

describe('LanguageServerProjects: the projects the server keeps although what it opens leaves them out', () => {
    it('a filter of fewer projects than the server started with: those left out stay loaded', async () => {
        const server = new LanguageServerProjects(async () => [web, core, worker]);
        expect(await server.open([web, core])).toEqual([worker]);
    });

    it('more projects than it has (Reload Project): none', async () => {
        const server = new LanguageServerProjects(async () => [web, core]);
        expect(await server.open([web, core, worker])).toEqual([]);
    });

    it('remembers every project opened since: a later, smaller set still leaves them in the server', async () => {
        const server = new LanguageServerProjects(async () => [web, core]);
        await server.open([web, core, worker]);
        expect(await server.open([web])).toEqual([core, worker]);
    });

    it('nothing known of the server\'s start (several solutions, no setting): only what was opened since counts', async () => {
        const server = new LanguageServerProjects(async () => undefined);
        expect(await server.open([web, core])).toEqual([]);
        expect(await server.open([web])).toEqual([core]);
    });

    it('reads the start once', async () => {
        const start = vi.fn(async () => [web, core, worker]);
        const server = new LanguageServerProjects(start);
        await server.open([web, core]);
        await server.open([web]);
        expect(start).toHaveBeenCalledTimes(1);
    });

    it('a server that has not started yet opens the setting fresh: what it will load replaces the start', async () => {
        const server = new LanguageServerProjects(async () => [web, core, worker]);
        server.startsWith([web, core]);
        expect(await server.open([web, core])).toEqual([]);
        expect(await server.open([web])).toEqual([core]);
    });

    it('compares paths as the system does (Windows and macOS ignore case)', async () => {
        const server = new LanguageServerProjects(async () => [web, core]);
        const other = process.platform === 'linux' ? core : core.toUpperCase();
        expect(await server.open([web, other])).toEqual([]);
    });
});

describe('projectsOfSolutionFile: what the server loads for a solution file', () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-projects-')); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    it('a .slnx: its projects, absolute (not its folders)', async () => {
        fs.writeFileSync(path.join(dir, 'App.slnx'),
            '<Solution>\n  <Folder Name="/src/">\n    <Project Path="src/App/App.csproj" />\n  </Folder>\n  <Project Path="Lib/Lib.csproj" />\n</Solution>\n');
        expect((await projectsOfSolutionFile(path.join(dir, 'App.slnx')))?.sort())
            .toEqual([path.join(dir, 'Lib/Lib.csproj'), path.join(dir, 'src/App/App.csproj')].sort());
    });

    it('a .slnf: the projects it loads', async () => {
        fs.writeFileSync(path.join(dir, 'App.slnx'), '<Solution>\n  <Project Path="App/App.csproj" />\n  <Project Path="Lib/Lib.csproj" />\n</Solution>\n');
        fs.writeFileSync(path.join(dir, 'App.slnf'), JSON.stringify({ solution: { path: 'App.slnx', projects: ['App\\App.csproj'] } }));
        expect(await projectsOfSolutionFile(path.join(dir, 'App.slnf'))).toEqual([path.join(dir, 'App/App.csproj')]);
    });

    it('a file that cannot be read: undefined (nothing known)', async () => {
        expect(await projectsOfSolutionFile(path.join(dir, 'Gone.slnx'))).toBeUndefined();
    });
});

describe('serverStart: what the server opened at its start', () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-start-')); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    // Windows CI run 51719489300: after Reload Window the server loaded the 4 projects of .vs/Contoso/Contoso.slnf; Unload Project of
    // Shop.Core rewrote that file before the first open was recorded, so the start was read as the 3 left and no Reload Window was offered
    it('the configured file is read when the start is taken, not at the first open (after Unload Project rewrote it)', async () => {
        const files: Record<string, string[]> = { [path.join(root, '.vs/App/App.slnf')]: [web, core, worker] };
        const start = serverStart(path.join(root, '.vs/App/App.slnf'), async () => undefined, async file => files[file]);
        files[path.join(root, '.vs/App/App.slnf')] = [web, worker];
        const server = new LanguageServerProjects(start);
        expect(await server.open([web, worker])).toEqual([core]);
    });

    it('no setting: the workspace\'s solution is looked for only when first needed', async () => {
        const discover = vi.fn(async () => [web]);
        const start = serverStart(undefined, discover);
        expect(discover).not.toHaveBeenCalled();
        expect(await start()).toEqual([web]);
    });
});
