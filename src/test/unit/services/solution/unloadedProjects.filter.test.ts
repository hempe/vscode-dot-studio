import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as path from 'path';
import { waitFor } from '@testing-library/react';
import { UnloadedProjects } from '../../../../services/solution/unloadedProjects';

class Memento {
    private values = new Map<string, unknown>();
    get<T>(key: string): T | undefined { return this.values.get(key) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
}

describe('UnloadedProjects with a solution filter open', () => {
    const sln = path.resolve('/r/App.sln');
    const filter = path.resolve('/r/Web.slnf');
    const [web, core, tests] = ['Web', 'Core', 'Tests'].map(n => path.resolve(`/r/${n}/${n}.csproj`));
    let state: Memento;

    beforeEach(() => {
        state = new Memento();
        UnloadedProjects.initialize(state as never);
        UnloadedProjects.closeFilter(sln);
    });

    it("unloads every project that is not in the filter, also ones the solution got later", () => {
        UnloadedProjects.openFilter(sln, filter, [web, core], [web, core, tests], 'h1');
        expect(UnloadedProjects.list(sln)).toEqual([tests]);
        expect(UnloadedProjects.activeFilter(sln)).toEqual({ filterPath: filter, filterProjects: [web, core], hash: 'h1' });
    });

    it("changes the session, not the plain solution's unloaded projects, and remembers it per filter", async () => {
        await UnloadedProjects.setUnloadedMany(sln, [web], true);          // the plain solution: Web unloaded
        UnloadedProjects.openFilter(sln, filter, [web, core], [web, core, tests], 'h1');
        expect(UnloadedProjects.list(sln)).toEqual([tests]);         // the filter decides, not the plain list
        await UnloadedProjects.setUnloadedMany(sln, [tests], false);
        await UnloadedProjects.setUnloadedMany(sln, [core], true);
        expect(UnloadedProjects.list(sln)).toEqual([core]);
        UnloadedProjects.closeFilter(sln);
        expect(UnloadedProjects.list(sln)).toEqual([web]);           // the plain solution: as before
        UnloadedProjects.openFilter(sln, filter, [web, core], [web, core, tests], 'h1');
        expect(UnloadedProjects.list(sln)).toEqual([core]);          // the session of the filter came back
    });

    it('forgets the session when the filter file changed', async () => {
        UnloadedProjects.openFilter(sln, filter, [web, core], [web, core, tests], 'h1');
        await UnloadedProjects.setUnloadedMany(sln, [tests], false);
        UnloadedProjects.closeFilter(sln);
        UnloadedProjects.openFilter(sln, filter, [web], [web, core, tests], 'h2');
        expect(UnloadedProjects.list(sln).sort()).toEqual([core, tests].sort());
    });

    it('changes several projects in one go, with one notification', async () => {
        const changed = vi.fn();
        const sub = UnloadedProjects.onDidChange(changed);
        await UnloadedProjects.setUnloadedMany(sln, [web, core], true);
        expect(UnloadedProjects.list(sln).sort()).toEqual([core, web].sort());
        expect(changed).toHaveBeenCalledTimes(1);
        sub.dispose();
    });

    it('unloads projects the solution got after the session was written', async () => {
        const extra = path.resolve('/r/Extra/Extra.csproj');
        UnloadedProjects.openFilter(sln, filter, [web], [web, core, tests], 'h1');
        await UnloadedProjects.setUnloadedMany(sln, [tests], false);
        UnloadedProjects.closeFilter(sln);
        UnloadedProjects.openFilter(sln, filter, [web], [web, core, tests, extra], 'h1');
        expect(UnloadedProjects.list(sln).sort()).toEqual([core, extra].sort());
    });

    it('forgets the sessions of filters whose file is gone when it writes one', async () => {
        const kept = { hash: 'x', unloaded: [], known: [] };
        await state.update('shinobi.filterSessions', { [path.resolve('/gone/Old.slnf')]: kept, [__filename]: kept });
        UnloadedProjects.initialize(state as never);
        UnloadedProjects.openFilter(sln, filter, [web], [web, core], 'h1');
        await waitFor(() => expect(Object.keys(state.get<Record<string, unknown>>('shinobi.filterSessions')!).sort()).toEqual([__filename, filter].sort()));
    });

    describe('on Windows and macOS, where paths are compared without case', () => {
        const platform = process.platform;
        beforeEach(() => { Object.defineProperty(process, 'platform', { value: 'darwin' }); });
        afterEach(() => { Object.defineProperty(process, 'platform', { value: platform }); });

        it('a filter project in another case is loaded; the unloaded ones are spelled as the solution has them', () => {
            UnloadedProjects.openFilter(sln, filter, [web.toLowerCase(), core], [web, core, tests], 'h1');
            expect(UnloadedProjects.list(sln)).toEqual([tests]);
            expect(UnloadedProjects.isUnloaded(sln, tests.toLowerCase())).toBe(true);
            expect(UnloadedProjects.activeFilter(sln.toLowerCase())?.filterPath).toBe(filter);
        });

        it('forgets the sessions of filters whose file is gone, keeps the others under their own spelling', async () => {
            const kept = { hash: 'x', unloaded: [], known: [] };
            await state.update('shinobi.filterSessions', { [path.resolve('/gone/Old.slnf')]: kept, [__filename]: kept });
            UnloadedProjects.initialize(state as never);
            UnloadedProjects.openFilter(sln, filter, [web], [web, core], 'h1');
            await waitFor(() => expect(Object.keys(state.get<Record<string, unknown>>('shinobi.filterSessions')!).sort()).toEqual([__filename, filter].sort()));
        });

        it('finds a session written under another case of the filter path', async () => {
            UnloadedProjects.openFilter(sln, filter, [web], [web, core, tests], 'h1');
            await UnloadedProjects.setUnloadedMany(sln, [core], false);
            UnloadedProjects.closeFilter(sln);
            UnloadedProjects.openFilter(sln, filter.toUpperCase(), [web], [web, core, tests], 'h1');
            expect(UnloadedProjects.list(sln)).toEqual([tests]);
        });

        it('a project reloaded in another case is reloaded', async () => {
            await UnloadedProjects.setUnloadedMany(sln, [web], true);
            await UnloadedProjects.setUnloadedMany(sln, [web.toLowerCase()], false);
            expect(UnloadedProjects.list(sln)).toEqual([]);
        });
    });
});
