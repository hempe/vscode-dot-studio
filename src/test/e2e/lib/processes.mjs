// Commands and servers a check starts outside VS Code: a shell command in the workspace, `dotnet run` until its URL answers, a local
// HTTP server.
import { exec, spawn } from 'node:child_process';
import { promisify } from 'node:util';

/** Runs a shell command in the workspace folder, without blocking (a feed served by this process keeps answering) (with the isolated HOME when isolateHome was called); returns the output, also of a failing command. */
export async function sh(ws, command) {
    try { return (await promisify(exec)(command, { cwd: ws.folder, encoding: 'utf8', env: process.env })).stdout; } catch (e) { return `${e.stdout ?? ''}${e.stderr ?? ''}`; }
}

/** A local HTTP server: `handler(req, res)`; returns { url (no trailing slash), close } */
export async function startServer(handler) {
    const { createServer } = await import('node:http');
    const server = createServer(handler);
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections?.(); server.close(); } };
}

/**
 * Starts `dotnet <args>` in `cwd` (with `env` added), asks `url` once a second until it answers (two minutes at most), stops the app; its
 * answer and output. Node only: also on Windows, where `exec` has no bash, curl or pkill
 */
export async function runAndFetch(cwd, args, url, env = {}) {
    const app = spawn('dotnet', args, { cwd, env: { ...process.env, ...env }, detached: process.platform !== 'win32' });
    let log = '';
    app.stdout.on('data', d => { log += d; });
    app.stderr.on('data', d => { log += d; });
    let answer = '';
    for (let i = 0; i < 120 && !answer; i++) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        answer = await fetch(url).then(r => r.text(), () => '');
    }
    // The whole process tree: dotnet run starts the app as a child
    // (Windows: the real children only, processes.mjs isChildOf; loaded here so that lib/ stays importable without chain/)
    if (process.platform === 'win32') (await import('../chain/runner/processes.mjs')).killTree(app.pid);
    else try { process.kill(-app.pid); } catch { app.kill(); }
    return { answer, log };
}
