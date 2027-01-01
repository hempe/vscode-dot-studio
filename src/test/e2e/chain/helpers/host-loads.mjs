// vscode-roslyn-host as the only C# provider (PW_CSHARP_HOST, lib/launch.mjs): Shinobi hands the host's server what to load through its
// API (openSolution, openProjects), and the host restarts its server for it. So there is no dotnet.defaultSolution, no solution filter
// of ours for the server and no Reload Window offer (#64 is the C# extensions' way): the chain's steps about those have host variants
// that assert the projects the server loaded, read from its log ("C# Language Server.log": "Successfully completed load of <project>"
// lines, then "Completed (re)load of N project(s)").

export const HOST = !!process.env.PW_CSHARP_HOST;

const COMPLETED = /Completed \(re\)load of \d+ project/;

/** How many loads the server's log has completed (`log`: the text of the C# logs, every session of the run) */
export const completedLoads = log => log.split(COMPLETED).length - 1;

/** The project files (names) of each load completed after the first `before`: a restart loads all, a project file's change reloads one */
export function loadsAfter(log, before) {
    return log.split(COMPLETED).slice(before, -1)
        .map(part => [...new Set([...part.matchAll(/Successfully completed load of (\S+)/g)].map(m => m[1].replace(/^.*[\\/]/, '')))].sort());
}

/** Whether one of `loads` is exactly these projects (names of their files) */
export const loadedExactly = (loads, projects) => loads.some(loaded => JSON.stringify(loaded) === JSON.stringify([...projects].sort()));
