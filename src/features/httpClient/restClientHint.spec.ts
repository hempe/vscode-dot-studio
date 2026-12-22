import { REST_CLIENT, RestClientHintDeps, showRestClientHint } from './restClientHint';

const deps = (overrides: Partial<RestClientHintDeps> & { answer?: (buttons: string[]) => string | undefined } = {}) => {
    const stored = new Map<string, boolean>();
    const calls = { shown: [] as string[], opened: [] as string[] };
    const value: RestClientHintDeps = {
        installed: id => id === REST_CLIENT,
        dismissed: () => stored.get('dismissed') ?? false,
        dismiss: async () => { stored.set('dismissed', true); },
        show: async (message, ...buttons) => { calls.shown.push(message); return overrides.answer ? overrides.answer(buttons) : undefined; },
        openExtension: async id => { calls.opened.push(id); },
        ...overrides,
    };
    return { value, calls, stored };
};

describe('the hint when REST Client is installed too', () => {
    it('says both register .http, that ours reads Visual Studio\'s format, and that REST Client can be turned off for the workspace', async () => {
        const { value, calls } = deps();
        await showRestClientHint(value);
        expect(calls.shown).toHaveLength(1);
        expect(calls.shown[0]).toMatch(/REST Client/);
        expect(calls.shown[0]).toMatch(/Visual Studio/);
        expect(calls.shown[0]).toMatch(/workspace/);
    });

    it('nothing without REST Client, or after Don\'t Show Again', async () => {
        const without = deps({ installed: () => false });
        await showRestClientHint(without.value);
        expect(without.calls.shown).toHaveLength(0);

        const answered = deps({ answer: buttons => buttons[1] });
        await showRestClientHint(answered.value);
        expect(answered.stored.get('dismissed')).toBe(true);
        await showRestClientHint(answered.value);
        expect(answered.calls.shown).toHaveLength(1);
    });

    it('the first button opens REST Client\'s page (where Disable (Workspace) is)', async () => {
        const { value, calls } = deps({ answer: buttons => buttons[0] });
        await showRestClientHint(value);
        expect(calls.opened).toEqual([REST_CLIENT]);
    });
});
