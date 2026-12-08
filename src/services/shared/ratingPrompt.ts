/** What the rating question remembers (in VS Code's global state, nothing leaves the machine) */
export interface RatingState {
    /** When the extension was first used with a solution open */
    readonly firstUse: number;
    /** The days it was used on (UTC dates), at most as many as needed */
    readonly useDays: readonly string[];
    /** How often it asked */
    readonly asked: number;
    readonly lastAsked?: number;
    /** Reviewed or Don't Ask Again: never again */
    readonly done?: boolean;
}

const DAY = 24 * 60 * 60 * 1000;
const WAIT_DAYS = 14;
const USE_DAYS = 5;
const AGAIN_DAYS = 60;
const MAX_ASKS = 2;

/** A day with a solution open */
export function recordUse(state: RatingState, now: number): RatingState {
    const day = new Date(now).toISOString().slice(0, 10);
    return state.useDays.includes(day) || state.useDays.length >= USE_DAYS ? state : { ...state, useDays: [...state.useDays, day] };
}

/**
 * Whether to ask for a review now, rarely and late so it is not in the way: not in the first 14 days, only after use on 5 different
 * days, and twice at most (Later asks once more at the earliest 60 days later); never after a review or Don't Ask Again
 */
export function shouldAskForRating(state: RatingState, now: number): boolean {
    if (state.done || state.asked >= MAX_ASKS) {
        return false;
    }
    if (now - state.firstUse < WAIT_DAYS * DAY || state.useDays.length < USE_DAYS) {
        return false;
    }
    return state.lastAsked === undefined || now - state.lastAsked >= AGAIN_DAYS * DAY;
}

/**
 * The review page of the store this editor installs extensions from: Microsoft's VS Code from the Visual Studio Marketplace, the
 * others (VSCodium, Cursor, Windsurf, Code - OSS builds) from Open VSX
 */
export function reviewUrl(uriScheme: string): string {
    return uriScheme === 'vscode' || uriScheme === 'vscode-insiders'
        ? 'https://marketplace.visualstudio.com/items?itemName=shinobi.dotnet-studio&ssr=false#review-details'
        : 'https://open-vsx.org/extension/shinobi/dotnet-studio/reviews';
}
