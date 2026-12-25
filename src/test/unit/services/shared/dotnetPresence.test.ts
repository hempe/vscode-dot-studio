import { beforeEach, describe, expect, it, vi } from "vitest";
const env = {
    documents: [] as { languageId: string }[],
    openListeners: new Set<(document: { languageId: string }) => void>(),
};

vi.mock('vscode', () => ({
    workspace: {
        get textDocuments() { return env.documents; },
        onDidOpenTextDocument: (listener: (document: { languageId: string }) => void) => {
            env.openListeners.add(listener);
            return { dispose: () => env.openListeners.delete(listener) };
        },
    },
}), { virtual: true });

type Presence = typeof import('../../../../services/shared/dotnetPresence');

/** A fresh copy of the module: what it found stays found for the window */
const load = (): Presence => {
    let presence: Presence | undefined;
    vi.isolateModules(async () => { presence = (await import('../../../../services/shared/dotnetPresence')); });
    return presence!;
};
const open = (languageId: string) => {
    env.documents.push({ languageId });
    [...env.openListeners].forEach(listener => listener({ languageId }));
};

beforeEach(() => {
    env.documents = [];
    env.openListeners.clear();
});

describe('whenDotnet (#144: nothing .NET starts in a folder without .NET files)', () => {
    it('waits in a folder without .NET files: an .xml or .http file opening changes nothing', () => {
        const { whenDotnet, isDotnetWindow } = load();
        const run = vi.fn();
        whenDotnet(run);
        open('xml');
        open('http');
        expect(run).not.toHaveBeenCalled();
        expect(isDotnetWindow()).toBe(false);
    });

    it('runs once when .NET files are found (at the start or appearing later), and right away after that', () => {
        const { whenDotnet, dotnetFound } = load();
        const run = vi.fn();
        whenDotnet(run);
        dotnetFound();
        dotnetFound();
        open('csharp');
        expect(run).toHaveBeenCalledTimes(1);
        // no listener left behind
        expect(env.openListeners.size).toBe(0);

        const later = vi.fn();
        whenDotnet(later);
        expect(later).toHaveBeenCalledTimes(1);
    });

    it('runs once when the first C# document opens, or right away when one is open', () => {
        const presence = load();
        const run = vi.fn();
        presence.whenDotnet(run);
        open('csharp');
        open('csharp');
        presence.dotnetFound();
        expect(run).toHaveBeenCalledTimes(1);

        const fresh = load();
        const now = vi.fn();
        fresh.whenDotnet(now);
        expect(now).toHaveBeenCalledTimes(1);
    });

    it('drops what was disposed before .NET was found', () => {
        const { whenDotnet, dotnetFound } = load();
        const run = vi.fn();
        whenDotnet(run).dispose();
        dotnetFound();
        open('csharp');
        expect(run).not.toHaveBeenCalled();
        expect(env.openListeners.size).toBe(0);
    });
});

// a module, not a script: its `env` is its own
export {};
