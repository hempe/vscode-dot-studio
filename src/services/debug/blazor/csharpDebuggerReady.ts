import * as vscode from 'vscode';
import { logger } from '../../../core/logger';
import { startCSharpExtension } from '../../shared/csharpExtensionCheck';
import { waitForLanguageServerRestore } from '../../build/languageServerRestore';

const log = logger('BlazorCSharpReady');

/** How long F5 on a Blazor WebAssembly app waits for the C# extension (its C# server starting on a cold machine takes up to half a minute) */
export const CSHARP_READY_WAIT_MS = 120_000;

/**
 * The C# extension is ready for a Blazor F5: initialized (its C# server started), and done loading and restoring the solution. An F5
 * while the server still loaded the projects started the app, the browser and the Wasm debugger, and the app's and the Wasm debugger's
 * sessions ended within seconds, without a word (four Windows CI failures, each with F5 up to 11 s before the load ended; F5 2 s after it
 * passed)
 */
async function csharpReady(): Promise<void> {
    const api = await startCSharpExtension<{ initializationFinished?: () => Promise<void> }>();
    await api?.initializationFinished?.();
    if (api) {
        await waitForLanguageServerRestore();
    }
}

/**
 * F5 on a Blazor WebAssembly app waits until the C# extension is ready (csharpReady). Microsoft's C# extension registers the provider of its
 * `blazorwasm` debug type only once its C# server initialized; F5 before that (right after opening the folder) ended at once with
 * "Couldn't find a debug adapter descriptor for debug type 'blazorwasm'" (Windows CI runs 53201315968, 53301828385). VS Code calls the
 * providers of a type one after the other, from a list that a provider registered meanwhile joins: ours is registered first (at our
 * activation), waits, and the C# extension's runs after it.
 */
export class BlazorWaitForCSharpProvider implements vscode.DebugConfigurationProvider {
    constructor(private readonly ready: () => Promise<void> | undefined = csharpReady, private readonly waitMs = CSHARP_READY_WAIT_MS) {}

    async resolveDebugConfiguration(_folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): Promise<vscode.DebugConfiguration> {
        if (config.request !== 'launch') {
            return config;
        }
        const started = Date.now();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timedOut = await Promise.race([
            Promise.resolve(this.ready()).then(() => false, error => { log.debug(`The C# extension did not start: ${error}`); return false; }),
            new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(true), this.waitMs); }),
        ]);
        clearTimeout(timer);
        const waited = Date.now() - started;
        if (timedOut) {
            log.warn(`F5 waited ${waited} ms for the C# extension, which is not ready: going on`);
        } else if (waited > 100) {
            log.info(`F5 waited ${waited} ms for the C# extension to be ready`);
        }
        return config;
    }
}
