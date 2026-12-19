import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { csharpBackend } from '../shared/csharpExtensionCheck';
import { logger } from '../../core/logger';

const log = logger('DotRushBridge');

/**
 * PROTOTYPE (probe/dotrush-2, #27): our refactoring handlers in DotRush's language server. DotRush has no request for extension
 * messages, but it loads the assemblies of its user setting `dotrush.roslyn.analyzerAssemblies` into its server; our
 * Shinobi.Refactorings.DotRush.dll (server-extension/Shinobi.Refactorings.DotRush) keeps the server's Workspace and answers the same
 * handlers over a Unix socket `$TMPDIR/shinobi-dotrush-<pid>.sock`, one JSON line per request. Only with SHINOBI_DOTRUSH_BRIDGE=1 in
 * the environment and DotRush as the C# backend: nothing of it runs otherwise.
 */
export class DotRushBridge {
    private static socket: string | undefined;
    private static nudged = false;

    static enabled(): boolean {
        return process.env.SHINOBI_DOTRUSH_BRIDGE === '1' && csharpBackend() === 'dotrush';
    }

    private static ask(socket: string, request: unknown): Promise<Record<string, unknown>> {
        return new Promise((resolve, reject) => {
            const client = net.createConnection(socket);
            let data = '';
            const timer = setTimeout(() => { client.destroy(); reject(new Error('the DotRush bridge did not answer')); }, 60000);
            client.on('data', chunk => {
                data += chunk.toString();
                const end = data.indexOf('\n');
                if (end >= 0) {
                    clearTimeout(timer);
                    client.end();
                    try { resolve(JSON.parse(data.slice(0, end)) as Record<string, unknown>); } catch (error) { reject(error as Error); }
                }
            });
            client.on('error', error => { clearTimeout(timer); reject(error); });
            client.write(JSON.stringify(request) + '\n');
        });
    }

    /** The socket of a live server whose solution is in this window's folders (the newest first) */
    private static async find(): Promise<string | undefined> {
        if (this.socket && fs.existsSync(this.socket)) {
            return this.socket;
        }
        const folders = (vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath);
        const candidates = fs.readdirSync(os.tmpdir()).filter(name => /^shinobi-dotrush-\d+\.sock$/.test(name)).map(name => path.join(os.tmpdir(), name))
            .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
        for (const candidate of candidates) {
            try {
                const hello = (await this.ask(candidate, { hello: true })).hello as { solution?: string } | undefined;
                if (!hello?.solution || folders.some(folder => !path.relative(folder, hello.solution!).startsWith('..'))) {
                    this.socket = candidate;
                    return candidate;
                }
            } catch {
                // a socket of a server that ended
            }
        }
        return undefined;
    }

    /** The handler's reply as through Microsoft's server ({ value, refusal, error }) */
    static async document(document: vscode.Uri, handler: string, message: unknown): Promise<{ value?: unknown; refusal?: string; error?: string }> {
        const socket = await this.find();
        if (!socket) {
            throw new Error('DotRush has not loaded Shinobi.Refactorings.DotRush.dll (dotrush.roslyn.analyzerAssemblies)');
        }
        const request = { handler, file: document.fsPath, message };
        let reply = await this.ask(socket, request);
        if (typeof reply.error === 'string' && reply.error.startsWith('no workspace yet') && !this.nudged) {
            // The bridge learns the workspace from DotRush's first code action request: ask for one once
            this.nudged = true;
            log.debug('the DotRush bridge has no workspace yet, asking for code actions once');
            await vscode.commands.executeCommand('vscode.executeCodeActionProvider', document, new vscode.Range(0, 0, 0, 0));
            reply = await this.ask(socket, request);
        }
        return reply;
    }
}
