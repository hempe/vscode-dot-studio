/** Show/Hide Unloaded Projects (Visual Studio's solution menu), for this session; undefined = the default */
export class UnloadedVisibility {
    private static showUnloaded: boolean | undefined;
    private static readonly listeners = new Set<() => void>();

    static onDidChange(listener: () => void): { dispose(): void } {
        this.listeners.add(listener);
        return { dispose: () => { this.listeners.delete(listener); } };
    }

    static get(): boolean | undefined {
        return this.showUnloaded;
    }

    static set(show: boolean | undefined): void {
        this.showUnloaded = show;
        this.listeners.forEach(listener => listener());
    }
}

/** Hidden: by default only with a filter open; Show/Hide Unloaded Projects decides when chosen; Show All Files shows them always */
export function hidesUnloaded(state: { filterOpen: boolean; showUnloaded: boolean | undefined; showAllFiles: boolean }): boolean {
    if (state.showAllFiles) {
        return false;
    }
    return state.showUnloaded === undefined ? state.filterOpen : !state.showUnloaded;
}
