/**
 * The extension's global storage folder (context.globalStorageUri), set by activate(). For code in a chunk that loads when first used
 * (src/features/loaders.ts) and has no context of its own: activate() cannot hand it over without importing that code. Pure, no `vscode`.
 */
let storagePath: string | undefined;

export function setExtensionStoragePath(path: string | undefined): void {
    storagePath = path;
}

export function extensionStoragePath(): string | undefined {
    return storagePath;
}
