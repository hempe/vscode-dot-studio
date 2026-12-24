// The review question in VS Code: two minutes after a solution opened, only when due, the right store, and its answers remembered
const ui = { answer: undefined as string | undefined, asked: [] as string[], opened: [] as string[], scheme: 'vscode' };
vi.mock('vscode', () => ({
    env: { get uriScheme() { return ui.scheme; }, openExternal: async (uri: { value: string }) => { ui.opened.push(uri.value); } },
    Uri: { parse: (value: string) => ({ value }) },
    window: { showInformationMessage: async (message: string) => { ui.asked.push(message); return ui.answer; } },
}), { virtual: true });

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RatingPrompt } from '../../../../services/shared/ratingPromptVsCode';

class Memento {
    values = new Map<string, unknown>();
    get<T>(key: string): T | undefined { return this.values.get(key) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
}

const DAY = 24 * 60 * 60 * 1000;
const due = () => ({ firstUse: Date.now() - 30 * DAY, useDays: ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'], asked: 0 });

describe('RatingPrompt', () => {
    beforeEach(() => { vi.useFakeTimers(); Object.assign(ui, { answer: undefined, asked: [], opened: [], scheme: 'vscode' }); });
    afterEach(() => vi.useRealTimers());

    const run = async (state: Memento) => {
        new RatingPrompt(state as never).solutionOpened();
        await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    };

    it('asks nothing on a fresh install', async () => {
        await run(new Memento());
        expect(ui.asked).toEqual([]);
    });

    it('when due, asks once, two minutes after a solution opened, naming the Marketplace in VS Code', async () => {
        const state = new Memento();
        state.values.set('shinobi.rating', due());
        await vi.advanceTimersByTimeAsync(0);
        new RatingPrompt(state as never).solutionOpened();
        await vi.advanceTimersByTimeAsync(60 * 1000);
        expect(ui.asked).toEqual([]);
        await vi.advanceTimersByTimeAsync(60 * 1000);
        expect(ui.asked).toHaveLength(1);
        expect(ui.asked[0]).toContain('Visual Studio Marketplace');
    });

    it('Write a Review opens the Open VSX reviews in VSCodium, and never asks again', async () => {
        ui.scheme = 'vscodium';
        ui.answer = 'Write a Review';
        const state = new Memento();
        state.values.set('shinobi.rating', due());
        await run(state);
        expect(ui.asked[0]).toContain('Open VSX');
        expect(ui.opened).toEqual(['https://open-vsx.org/extension/shinobi/dotnet-studio/reviews']);
        expect((state.get('shinobi.rating') as { done?: boolean }).done).toBe(true);
    });

    it("Don't Ask Again ends it; Later counts as asked once", async () => {
        ui.answer = "Don't Ask Again";
        const never = new Memento();
        never.values.set('shinobi.rating', due());
        await run(never);
        expect((never.get('shinobi.rating') as { done?: boolean }).done).toBe(true);

        ui.answer = 'Later';
        const later = new Memento();
        later.values.set('shinobi.rating', due());
        await run(later);
        const afterLater = later.get('shinobi.rating') as { asked: number; done?: boolean };
        expect(afterLater.asked).toBe(1);
        expect(afterLater.done).toBeFalsy();
        expect(ui.opened).toEqual([]);
    });
});
