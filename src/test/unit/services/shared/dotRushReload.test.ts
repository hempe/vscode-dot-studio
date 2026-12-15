// DotRush's server picks up changed project files only on a reload of its workspace (probed: a package added with `dotnet add package`
// stayed unknown for 2 minutes, issue #27): project file changes on disk reload it once they settle
const env = { installed: ['nromanov.dotrush'] as string[], active: true, commands: [] as unknown[][] };
jest.mock('vscode', () => ({
    extensions: { getExtension: (id: string) => env.installed.includes(id) ? { id, isActive: env.active } : undefined },
    commands: { executeCommand: async (...args: unknown[]) => { env.commands.push(args); } },
}), { virtual: true });

import { createDotRushProjectReload } from '../../../../services/shared/dotRushReload';

describe('reloading DotRush after project file changes', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        Object.assign(env, { installed: ['nromanov.dotrush'], active: true, commands: [] });
    });
    afterEach(() => jest.useRealTimers());

    it('changes close together reload once, after they settle', () => {
        const reload = createDotRushProjectReload(3000);
        reload.changed();
        jest.advanceTimersByTime(2000);
        reload.changed();
        jest.advanceTimersByTime(2999);
        expect(env.commands).toEqual([]);
        jest.advanceTimersByTime(1);
        expect(env.commands).toEqual([['dotrush.reloadWorkspace']]);
    });

    it('nothing with a C# extension (its server watches the project files), or before DotRush runs', () => {
        env.installed = ['ms-dotnettools.csharp', 'nromanov.dotrush'];
        const reload = createDotRushProjectReload(10);
        reload.changed();
        env.installed = ['nromanov.dotrush'];
        env.active = false;
        reload.changed();
        jest.advanceTimersByTime(100);
        expect(env.commands).toEqual([]);
    });

    it('a pending reload is dropped on dispose', () => {
        const reload = createDotRushProjectReload(10);
        reload.changed();
        reload.dispose();
        jest.advanceTimersByTime(100);
        expect(env.commands).toEqual([]);
    });
});
