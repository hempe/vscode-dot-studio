// VS Code asks a file for its code lenses a moment (about 0.4 s) after its editor opens or gets the focus, and cancels that question
// when the editor loses the focus before (a command run right away, a click into a view): it asks again only when the editor gets the
// focus back or the file changes. A .http file opened and left at once showed no "Send request" until then (#182). This notes which
// shown .http editors were never asked and makes VS Code ask them (the provider's onDidChangeCodeLenses), which it does also for an
// editor without the focus. Part of the activation (entry.ts): no vscode import, the caller passes what it needs.

/** The part of a text editor this needs */
export interface LensEditor {
    readonly document: { readonly uri: { toString(): string } };
}

export class UnaskedLensRefresh<E extends LensEditor = LensEditor> {
    /** The lens documents in a visible editor */
    private shown = new Set<string>();
    /** The documents VS Code asked for lenses while (or right before) they were shown */
    private readonly askedFor = new Set<string>();
    private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

    /**
     * @param isLensDocument whether the editor's file gets lenses from the provider
     * @param refresh fires the provider's onDidChangeCodeLenses
     * @param delayMs how long after it is shown a file that was not asked gets a refresh
     * @param tries refreshes at most, one per `delayMs`, while it still is not asked
     */
    constructor(
        private readonly isLensDocument: (editor: E) => boolean,
        private readonly refresh: () => void,
        private readonly delayMs = 1000,
        private readonly tries = 3,
    ) {}

    /** VS Code asked the provider for this document's lenses */
    asked(uri: string): void {
        this.askedFor.add(uri);
    }

    /** The visible editors changed (and once at the start with those already there) */
    visibleEditorsChanged(editors: readonly E[]): void {
        const now = new Set(editors.filter(editor => this.isLensDocument(editor)).map(editor => editor.document.uri.toString()));
        for (const uri of now) {
            if (!this.shown.has(uri)) {
                this.schedule(uri, this.tries);
            }
        }
        for (const uri of this.shown) {
            if (!now.has(uri)) {
                // shown again later, VS Code asks again (an answer that came before the editor was reported shown counts)
                this.askedFor.delete(uri);
                this.stop(uri);
            }
        }
        this.shown = now;
    }

    dispose(): void {
        this.timers.forEach(timer => clearTimeout(timer));
        this.timers.clear();
    }

    private schedule(uri: string, tries: number): void {
        this.stop(uri);
        this.timers.set(uri, setTimeout(() => {
            this.timers.delete(uri);
            if (!this.shown.has(uri) || this.askedFor.has(uri)) {
                return;
            }
            this.refresh();
            if (tries > 1) {
                this.schedule(uri, tries - 1);
            }
        }, this.delayMs));
    }

    private stop(uri: string): void {
        clearTimeout(this.timers.get(uri));
        this.timers.delete(uri);
    }
}
