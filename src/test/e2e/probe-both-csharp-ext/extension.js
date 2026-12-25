// Probe extension for probe-both-csharp.mjs: what the extension API says about the two C# extensions (installed, isActive, exports)
// at activation, 20 s later, when a coreclr launch is resolved (where our providers decide which debugger runs), and the debugger's
// exception filters from its initialize response (vsdbg and netcoredbg differ). Appends to <workspace>/../probe-state.jsonl
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const ids = ['ms-dotnettools.csharp', 'muhammad-sammy.csharp'];

function state(when) {
    return {
        when, at: new Date().toISOString(), extensions: ids.map(id => {
            const e = vscode.extensions.getExtension(id);
            let exportsKind;
            try {
                exportsKind = e && e.isActive ? (e.exports === undefined ? 'undefined' : `${typeof e.exports}:${Object.keys(e.exports || {}).slice(0, 6).join(',')}`) : 'n/a';
            } catch (err) {
                exportsKind = `throws ${err.message}`;
            }
            return { id, installed: !!e, isActive: !!(e && e.isActive), exportsKind };
        }),
    };
}

function write(when) {
    const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
    if (folder) fs.appendFileSync(path.join(folder.uri.fsPath, '..', 'probe-state.jsonl'), JSON.stringify(state(when)) + '\n');
}

exports.activate = context => {
    write('activate');
    setTimeout(() => write('activate+20s'), 20000);
    context.subscriptions.push(
        vscode.debug.registerDebugConfigurationProvider('coreclr', {
            resolveDebugConfiguration(_folder, config) { write(`resolve noDebug=${!!config.noDebug}`); return config; },
        }),
        vscode.debug.registerDebugAdapterTrackerFactory('coreclr', {
            createDebugAdapterTracker() {
                return {
                    onDidSendMessage(m) {
                        if (m.type === 'response' && m.command === 'initialize') {
                            write(`initialize filters=${JSON.stringify(((m.body && m.body.exceptionBreakpointFilters) || []).map(f => f.filter))}`);
                        }
                    },
                };
            },
        }),
    );
};
