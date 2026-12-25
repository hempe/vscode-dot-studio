import * as path from 'path';
import { upperCaseDrive } from '../../core/windowsPath';
import { pathKey } from '../project/items/projectItems';

interface Memento {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): Thenable<void>;
}

const KEY = 'shinobi.recentSolutions';
/** The pinned entries, in the order they were pinned */
const PINNED_KEY = 'shinobi.recentSolutions.pinned';

const same = (a: string, b: string) => pathKey(path.normalize(a)) === pathKey(path.normalize(b));

/** An entry of the list: the file, and whether it is pinned to the top */
export interface RecentEntry {
    readonly file: string;
    readonly pinned: boolean;
}

/**
 * Visual Studio's File > Recent Projects and Solutions: the solutions, solution filters and projects opened last, newest first, in
 * global state (the same list in every window). As in Visual Studio's start window, entries can be pinned: they stay on top, are not
 * pushed off by newer ones and do not count against `limit` (the setting `shinobi.solution.recentCount`; 0 keeps no list).
 */
export class RecentSolutions {
    private static state: Memento | undefined;
    /** Visual Studio's default for "Items shown in recently used lists" until the activation hands over the setting */
    private static limit: () => number = () => 10;
    private static readonly listeners = new Set<() => void>();

    /** At the activation */
    static initialize(state: Memento, limit: () => number): void {
        this.state = state;
        this.limit = limit;
    }

    /**
     * The entries as shown: the pinned ones first, then the others newest first, at most the setting's number of those. A Windows path
     * with its drive letter in upper case as Visual Studio shows it (VS Code's `fsPath`, where most come from, has `c:\...`)
     */
    static entries(): RecentEntry[] {
        if (this.limit() <= 0) {
            return [];
        }
        const pinned = this.pinned();
        const recent = this.recent().filter(file => !pinned.some(other => same(other, file))).slice(0, Math.max(0, this.limit()));
        return [...pinned.map(file => ({ file: upperCaseDrive(file), pinned: true })), ...recent.map(file => ({ file: upperCaseDrive(file), pinned: false }))];
    }

    /** The files as shown (pinned first) */
    static list(): string[] {
        return this.entries().map(entry => entry.file);
    }

    /** Opened now: first among the recent ones (moved there when it was in the list already; a pinned one stays where it is) */
    static async add(file: string): Promise<void> {
        if (!this.state || this.pinned().some(other => same(other, file))) {
            return;
        }
        const files = [file, ...this.recent().filter(other => !same(other, file))].slice(0, Math.max(0, this.limit()));
        await this.save(files, this.pinned());
    }

    /** Off the list (Remove from List, or the file is gone), pinned or not */
    static async remove(file: string): Promise<void> {
        const recent = this.recent();
        const pinned = this.pinned();
        const keptRecent = recent.filter(other => !same(other, file));
        const keptPinned = pinned.filter(other => !same(other, file));
        if (keptRecent.length !== recent.length || keptPinned.length !== pinned.length) {
            await this.save(keptRecent, keptPinned);
        }
    }

    /** Pin to top / Unpin, as in Visual Studio's start window; an unpinned entry goes back among the recent ones */
    static async setPinned(file: string, pin: boolean): Promise<void> {
        const pinned = this.pinned().filter(other => !same(other, file));
        const recent = this.recent().filter(other => !same(other, file));
        await this.save(pin ? recent : [file, ...recent].slice(0, Math.max(0, this.limit())), pin ? [...pinned, file] : pinned);
    }

    /** Whether the file is on the list (what the Solution Explorer may ask to open) */
    static has(file: string): boolean {
        return this.list().some(other => same(other, file));
    }

    /** Called when the list changed (the Solution Explorer shows it when no solution is open) */
    static onDidChange(listener: () => void): { dispose(): void } {
        this.listeners.add(listener);
        return { dispose: () => this.listeners.delete(listener) };
    }

    private static stored(key: string): string[] {
        const stored = this.state?.get<unknown>(key);
        return Array.isArray(stored) ? stored.filter((file): file is string => typeof file === 'string') : [];
    }

    private static recent(): string[] {
        return this.stored(KEY);
    }

    private static pinned(): string[] {
        return this.stored(PINNED_KEY);
    }

    private static async save(recent: string[], pinned: string[]): Promise<void> {
        await this.state?.update(KEY, recent);
        await this.state?.update(PINNED_KEY, pinned);
        for (const listener of this.listeners) {
            listener();
        }
    }
}
