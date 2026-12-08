import * as vscode from 'vscode';
import { RatingState, recordUse, reviewUrl, shouldAskForRating } from './ratingPrompt';
import { t } from '../../core/i18n';

const STATE_KEY = 'shinobi.rating';
/** Not while VS Code starts: a while after a solution opened */
const DELAY_MS = 2 * 60 * 1000;

/**
 * Asks for a review in the store this editor installs from, rarely and late (see shouldAskForRating): counts the days a solution is
 * open, and once per session a while after one opened looks whether it is time. Nothing is sent anywhere.
 */
export class RatingPrompt {
    private checked = false;

    constructor(private readonly state: vscode.Memento) { }

    /** A solution is open: a day of use, and the one check of this session later */
    solutionOpened(): void {
        const now = Date.now();
        const current = this.state.get<RatingState>(STATE_KEY) ?? { firstUse: now, useDays: [], asked: 0 };
        void this.state.update(STATE_KEY, recordUse(current, now));
        if (!this.checked) {
            this.checked = true;
            setTimeout(() => void this.askIfDue(), DELAY_MS);
        }
    }

    private async askIfDue(): Promise<void> {
        const current = this.state.get<RatingState>(STATE_KEY);
        if (!current || !shouldAskForRating(current, Date.now())) {
            return;
        }
        const marketplace = vscode.env.uriScheme === 'vscode' || vscode.env.uriScheme === 'vscode-insiders';
        const store = marketplace ? 'Visual Studio Marketplace' : 'Open VSX';
        const review = t('Write a Review');
        const later = t('Later');
        const never = t("Don't Ask Again");
        const answer = await vscode.window.showInformationMessage(
            t('Is Shinobi .NET Studio useful to you? A short review on {0} helps other .NET developers find it.', store), review, later, never);
        const asked = { ...current, asked: current.asked + 1, lastAsked: Date.now() };
        if (answer === review) {
            await vscode.env.openExternal(vscode.Uri.parse(reviewUrl(vscode.env.uriScheme)));
            await this.state.update(STATE_KEY, { ...asked, done: true });
        } else if (answer === never) {
            await this.state.update(STATE_KEY, { ...asked, done: true });
        } else {
            // Later, or closed: once more at the earliest 60 days later
            await this.state.update(STATE_KEY, asked);
        }
    }
}
