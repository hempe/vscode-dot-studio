import { RatingState, recordUse, reviewUrl, shouldAskForRating } from './ratingPrompt';

const DAY = 24 * 60 * 60 * 1000;
const start = Date.UTC(2026, 11, 1);
const fresh = (): RatingState => ({ firstUse: start, useDays: [], asked: 0 });
const usedOn = (state: RatingState, days: number[]) => days.reduce((s, day) => recordUse(s, start + day * DAY), state);

// Asks for a review rarely and late: someone who only tried it never sees it, and it asks twice at most
describe('shouldAskForRating', () => {
    it('not in the first 14 days, whatever the use', () => {
        expect(shouldAskForRating(usedOn(fresh(), [0, 1, 2, 3, 4, 5, 6]), start + 13 * DAY)).toBe(false);
    });

    it('not before the extension was used on 5 different days', () => {
        expect(shouldAskForRating(usedOn(fresh(), [0, 1, 2, 3]), start + 30 * DAY)).toBe(false);
        expect(shouldAskForRating(usedOn(fresh(), [0, 1, 2, 3, 20]), start + 30 * DAY)).toBe(true);
    });

    it('several uses on one day count once', () => {
        const state = [0, 0.1, 0.2, 0.3, 0.4].reduce((s, day) => recordUse(s, start + day * DAY), fresh());
        expect(state.useDays).toHaveLength(1);
    });

    it('after Later, once more at the earliest 60 days later, then never again', () => {
        const used = usedOn(fresh(), [0, 1, 2, 3, 20]);
        const later = { ...used, asked: 1, lastAsked: start + 30 * DAY };
        expect(shouldAskForRating(later, start + 60 * DAY)).toBe(false);
        expect(shouldAskForRating(later, start + 91 * DAY)).toBe(true);
        expect(shouldAskForRating({ ...later, asked: 2, lastAsked: start + 91 * DAY }, start + 400 * DAY)).toBe(false);
    });

    it('never after Don\'t Ask Again or a review', () => {
        const used = usedOn(fresh(), [0, 1, 2, 3, 20]);
        expect(shouldAskForRating({ ...used, done: true }, start + 30 * DAY)).toBe(false);
    });
});

describe('reviewUrl: the store this editor installs from', () => {
    it("Microsoft's VS Code: the Visual Studio Marketplace", () => {
        expect(reviewUrl('vscode')).toBe('https://marketplace.visualstudio.com/items?itemName=shinobi.dotnet-studio&ssr=false#review-details');
        expect(reviewUrl('vscode-insiders')).toContain('marketplace.visualstudio.com');
    });

    it('VSCodium, Cursor, Windsurf and the other builds: Open VSX', () => {
        for (const scheme of ['vscodium', 'cursor', 'windsurf', 'code-oss']) {
            expect(reviewUrl(scheme)).toBe('https://open-vsx.org/extension/shinobi/dotnet-studio/reviews');
        }
    });
});
