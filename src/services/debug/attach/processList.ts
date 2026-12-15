import { t } from '../../../core/i18n';

/** A running process as the operating system lists it */
export interface ProcessEntry {
    pid: number;
    ppid: number;
    /** The executable: the first word of the command line on Linux and macOS, the image path on Windows */
    command: string;
    /** The whole command line, including the executable */
    args: string;
}

/** Parses `ps -ww -eo pid=,ppid=,args=` (Linux and macOS): `  1234  1000 /usr/bin/dotnet /srv/App.dll --urls x` */
export function parsePsOutput(output: string): ProcessEntry[] {
    const entries: ProcessEntry[] = [];
    for (const line of output.split(/\r?\n/)) {
        const match = /^\s*(\d+)\s+(\d+)\s+(.*?)\s*$/.exec(line);
        if (!match) {
            continue;
        }
        const args = match[3];
        if (!args) {
            continue;
        }
        entries.push({ pid: Number(match[1]), ppid: Number(match[2]), command: args.split(/\s+/)[0], args });
    }
    return entries;
}

interface WindowsProcess {
    ProcessId?: number;
    ParentProcessId?: number;
    Name?: string | null;
    ExecutablePath?: string | null;
    CommandLine?: string | null;
}

/**
 * The process list on Windows, run by Windows PowerShell 5.1. Its redirected output is in the console's code page, which turns
 * "Prüfung-测试" into "Pr�fung-??" (the apphost's path no longer exists and the process is not listed); the JSON is therefore sent as
 * base64 of its UTF-8 bytes, which is ASCII, behind a marker that sets it apart from anything else PowerShell writes. A failing
 * Get-CimInstance stops the script with an error (otherwise it gave an empty list: "No running .NET processes found").
 */
export const WINDOWS_PROCESS_SCRIPT =
    "$ErrorActionPreference = 'Stop'; " +
    "'processes:' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string](Get-CimInstance Win32_Process | " +
    'Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress)))';

/** The JSON of {@link WINDOWS_PROCESS_SCRIPT}'s output; throws, with the output, when there is no list in it */
export function decodeWindowsProcessOutput(stdout: string): string {
    const match = /^processes:([A-Za-z0-9+/=]*)\s*$/m.exec(stdout);
    if (!match) {
        throw new Error(t('PowerShell did not list the processes: {0}', stdout.trim().slice(0, 300) || t('(no output)')));
    }
    return Buffer.from(match[1], 'base64').toString('utf8');
}

/**
 * Parses `Get-CimInstance Win32_Process | Select ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress`.
 * One process is a single object, several are an array; system processes have no command line.
 */
export function parseWindowsProcesses(output: string): ProcessEntry[] {
    const text = output.replace(/^﻿/, '').trim();
    if (!text) {
        return [];
    }
    let json: unknown;
    try {
        json = JSON.parse(text);
    } catch {
        throw new Error(t('The process list is not JSON: {0}', text.slice(0, 300)));
    }
    const items = (Array.isArray(json) ? json : [json]) as WindowsProcess[];
    const entries: ProcessEntry[] = [];
    for (const item of items) {
        if (!item || typeof item.ProcessId !== 'number') {
            continue;
        }
        const command = item.ExecutablePath || item.Name || '';
        entries.push({
            pid: item.ProcessId,
            ppid: typeof item.ParentProcessId === 'number' ? item.ParentProcessId : 0,
            command,
            args: item.CommandLine || command,
        });
    }
    return entries;
}
