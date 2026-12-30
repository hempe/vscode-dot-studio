// The activation's startup wiring (src/activation/startup.ts): what makes the Startup configuration stale, the tree's bold startup
// project and the status bar. These were closures and static listeners in activate() and activation/state.ts, seen only in the real editor.
import { describe, expect, it, vi } from "vitest";

import { extensionsChanged, registerStartup, StartupDeps, unloadedProjectsChanged } from '../../../activation/startup';

/** A fake event: records its listener, `fire` calls it */
function fakeEvent<T = void>() {
    const listeners: ((value: T) => unknown)[] = [];
    const subscribe = vi.fn((listener: (value: T) => unknown) => {
        listeners.push(listener);
        return { dispose: vi.fn(() => { listeners.splice(listeners.indexOf(listener), 1); }) };
    });
    return Object.assign(subscribe, { fire: (value: T) => listeners.forEach(listener => listener(value)), listeners });
}

function fakeDeps(overrides: Partial<StartupDeps> = {}) {
    const events = {
        startupChanged: fakeEvent(),
        buildConfiguration: fakeEvent(),
        startupChoice: fakeEvent(),
        unloadedProjects: fakeEvent(),
        unloadedVisibility: fakeEvent(),
        extensions: fakeEvent(),
        configuration: fakeEvent<{ affectsConfiguration(section: string): boolean }>(),
    };
    const statusBar = { refresh: vi.fn(), dispose: vi.fn() };
    const base = {
        startup: { project: vi.fn((): string | null => '/repo/Web/Web.csproj'), invalidate: vi.fn(async () => undefined), onDidChange: events.startupChanged },
        buildConfigurationChanged: events.buildConfiguration,
        startupChoiceChanged: events.startupChoice,
        unloadedProjectsChanged: events.unloadedProjects,
        unloadedVisibilityChanged: events.unloadedVisibility,
        extensionsChanged: events.extensions,
        configurationChanged: events.configuration,
        isAspireAppHost: vi.fn(() => false),
        activeSolution: vi.fn(() => ({ solutionPath: '/repo/App.sln', projects: new Map([['/repo/Web/Web.csproj', {}], ['/repo/Lib/Lib.csproj', {}]]) })),
        applyUnloadedToLanguageServer: vi.fn(async () => undefined),
        refreshTree: vi.fn(),
        createStatusBar: vi.fn(() => statusBar),
    };
    const deps = { ...base, ...overrides } as typeof base;
    return { deps, events, statusBar };
}

const settingsChange = (...sections: string[]) => ({ affectsConfiguration: (section: string) => sections.includes(section) });

describe('registerStartup', () => {
    it('makes the status bar, returns it and releases it with the extension', () => {
        const { deps, statusBar } = fakeDeps();
        const subscriptions: { dispose(): unknown }[] = [];
        expect(registerStartup(subscriptions, deps)).toBe(statusBar);
        expect(subscriptions).toContain(statusBar);
    });

    it('releases every listener with the extension', () => {
        const { deps, events } = fakeDeps();
        const subscriptions: { dispose(): unknown }[] = [];
        registerStartup(subscriptions, deps);
        subscriptions.forEach(subscription => subscription.dispose());
        expect(Object.values(events).map(event => event.listeners.length)).toEqual(Object.values(events).map(() => 0));
    });

    it('invalidates the Startup configuration when the solution configuration or the startup choice changes', () => {
        const { deps, events } = fakeDeps();
        registerStartup([], deps);
        events.buildConfiguration.fire();
        events.startupChoice.fire();
        expect(deps.startup.invalidate.mock.calls).toEqual([['solution configuration'], ['startup choice']]);
    });

    it('shows the tree again when the startup changed (the startup project in bold) and on Show/Hide Unloaded Projects', () => {
        const { deps, events } = fakeDeps();
        registerStartup([], deps);
        events.startupChanged.fire();
        events.unloadedVisibility.fire();
        expect(deps.refreshTree).toHaveBeenCalledTimes(2);
        expect(deps.startup.invalidate).not.toHaveBeenCalled();
    });

    it('invalidates the Startup configuration for the settings launch.json and tasks.json carry, not for others', () => {
        const { deps, events } = fakeDeps();
        registerStartup([], deps);
        events.configuration.fire(settingsChange('shinobi.solutionExplorer.fileNesting'));
        expect(deps.startup.invalidate).not.toHaveBeenCalled();
        for (const section of ['shinobi.debug.console', 'shinobi.build.maxCpuCount', 'shinobi.build.reuseNodes', 'shinobi.build.emitGeneratedFiles']) {
            events.configuration.fire(settingsChange(section));
        }
        expect(deps.startup.invalidate.mock.calls).toEqual([['settings'], ['settings'], ['settings'], ['settings']]);
    });
});

describe('unloadedProjectsChanged', () => {
    it('invalidates the Startup configuration, shows the tree again and hands the projects to the C# language server', () => {
        const { deps } = fakeDeps();
        unloadedProjectsChanged(deps);
        expect(deps.startup.invalidate).toHaveBeenCalledWith('unloaded projects');
        expect(deps.refreshTree).toHaveBeenCalled();
        expect(deps.applyUnloadedToLanguageServer).toHaveBeenCalledWith('/repo/App.sln', ['/repo/Web/Web.csproj', '/repo/Lib/Lib.csproj']);
    });

    it('without a solution the language server is left alone', () => {
        const { deps } = fakeDeps({ activeSolution: vi.fn(() => undefined) });
        unloadedProjectsChanged(deps);
        expect(deps.startup.invalidate).toHaveBeenCalledWith('unloaded projects');
        expect(deps.applyUnloadedToLanguageServer).not.toHaveBeenCalled();
    });
});

describe('extensionsChanged', () => {
    it('an Aspire AppHost as startup project: the Startup configuration is written again (it starts through the Aspire extension)', () => {
        const { deps } = fakeDeps({ isAspireAppHost: vi.fn(() => true) });
        extensionsChanged(deps);
        expect(deps.startup.invalidate).toHaveBeenCalledWith('extensions changed');
    });

    it('another startup project, or none: nothing changes', () => {
        const { deps } = fakeDeps();
        extensionsChanged(deps);
        deps.startup.project.mockReturnValue(null);
        extensionsChanged(deps);
        expect(deps.startup.invalidate).not.toHaveBeenCalled();
    });
});
