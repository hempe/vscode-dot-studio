import * as path from 'path';

/**
 * The name of a copy pasted into the folder it came from, as Visual Studio (and Windows Explorer) names it: `Program - Copy.cs`,
 * then `Program - Copy (2).cs` and on while `isTaken` says the name exists; only the last extension stays apart (`Index.cshtml - Copy.cs`)
 */
export function copyName(name: string, isTaken: (candidate: string) => boolean): string {
    const extension = path.extname(name);
    const stem = name.slice(0, name.length - extension.length);
    for (let n = 1; ; n++) {
        const candidate = `${stem} - Copy${n === 1 ? '' : ` (${n})`}${extension}`;
        if (!isTaken(candidate)) {
            return candidate;
        }
    }
}
