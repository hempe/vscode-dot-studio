import { promises as fs } from 'fs';

const BOM = '﻿';

/**
 * Runs a command that rewrites the solution file (`dotnet sln add`, `dotnet sln remove`) and then puts back the file's line ends
 * and its byte order mark as they were: on Linux and macOS dotnet writes the whole file with LF and a BOM, so a .sln made with
 * Visual Studio (CRLF) showed every line as changed. A .slnx comes back with LF, without a BOM and without its XML declaration
 * (leaving a blank first line), so the declaration is put back too. A file that could not be read before is left as the
 * command wrote it.
 */
export async function keepSolutionTextStyle<T>(file: string, run: () => Promise<T>): Promise<T> {
    const before = await fs.readFile(file, 'utf8').catch(() => undefined);
    const result = await run();
    if (before === undefined) {
        return result;
    }
    const after = await fs.readFile(file, 'utf8').catch(() => undefined);
    if (after === undefined) {
        return result;
    }
    const eol = before.includes('\r\n') ? '\r\n' : before.includes('\n') ? '\n' : undefined;
    let text = after;
    const declaration = /^\uFEFF?(<\?xml[^>]*\?>)(\s*)/.exec(before);
    if (declaration && !/^\uFEFF?\s*<\?xml/.test(text)) {
        text = declaration[1] + declaration[2] + text.replace(/^\uFEFF?\s*/, '');
    }
    if (eol !== undefined) {
        text = text.replace(/\r?\n/g, eol);
    }
    const hadBom = before.startsWith(BOM);
    if (!hadBom && text.startsWith(BOM)) {
        text = text.slice(1);
    } else if (hadBom && !text.startsWith(BOM)) {
        text = BOM + text;
    }
    if (text !== after) {
        await fs.writeFile(file, text, 'utf8');
    }
    return result;
}
