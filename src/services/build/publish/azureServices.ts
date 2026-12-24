import * as vscode from 'vscode';
import { execFile } from 'child_process';
import { AuthDeps } from './azureAuth';
import { AzureHttp } from './azureArm';

/** VS Code's Microsoft account and the Azure CLI, for azureToken */
export const authDeps: AuthDeps = {
    getSession: async (scopes, options) => vscode.authentication.getSession('microsoft', scopes, options),
    exec: (command, args) => new Promise((resolve, reject) => {
        // az is az.cmd on Windows, which needs a shell
        execFile(command, args, { timeout: 60_000, shell: process.platform === 'win32', windowsHide: true }, (error, stdout) => error ? reject(error) : resolve(stdout));
    }),
};

/** VS Code's fetch (it follows VS Code's proxy settings) */
export const azureHttp: AzureHttp = (url, init) => fetch(url, { method: init.method ?? 'GET', headers: init.headers, body: init.body as BodyInit | undefined });
