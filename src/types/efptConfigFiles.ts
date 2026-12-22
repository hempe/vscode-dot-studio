// Which EF Core Power Tools configurations a project folder has. A file of its own: the Solution Explorer asks it for every
// project (Refresh from Database), and the rest of efptConfig.ts loads only with Reverse Engineer (src/features/loaders.ts).

/** Power Tools' configuration files in a project folder: `efpt.config.json`, then `efpt.<name>.config.json` (Power Tools lets you pick one) */
export function configFileNames(files: readonly string[]): string[] {
    const configs = files.filter(file => /^efpt(\.[^.]+)?\.config\.json$/i.test(file));
    return configs.sort((a, b) => (a.toLowerCase() === 'efpt.config.json' ? -1 : 0) - (b.toLowerCase() === 'efpt.config.json' ? -1 : 0) || a.localeCompare(b));
}
