import * as path from 'path';

/** One line of a Cobertura report: how often it ran, and its branches when it has any */
export interface LineCoverage {
    readonly hits: number;
    readonly branches?: { readonly covered: number; readonly total: number };
}

/** Per source file (absolute path), per line number (1-based) */
export type CoverageReport = Map<string, Map<number, LineCoverage>>;

const unescapeXml = (value: string) => value
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

const attribute = (attributes: string, name: string) => {
    const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
    return match ? unescapeXml(match[1] ?? match[2]) : undefined;
};

const isAbsolute = (file: string) => path.isAbsolute(file) || /^[A-Za-z]:[\\/]/.test(file);

/** Two entries of one line (a line listed per method and per class, or by two reports): run as often as both, the branches of the one that covers more */
function combine(a: LineCoverage | undefined, b: LineCoverage, add: boolean): LineCoverage {
    if (!a) {
        return b;
    }
    const branches = !a.branches ? b.branches : !b.branches ? a.branches
        : { covered: Math.max(a.branches.covered, b.branches.covered), total: Math.max(a.branches.total, b.branches.total) };
    return { hits: add ? a.hits + b.hits : Math.max(a.hits, b.hits), ...(branches ? { branches } : {}) };
}

/**
 * The lines of a Cobertura report (coverlet, Microsoft's collector). A relative file name is joined to the `<source>`
 * where the file exists (coverlet.MTP lists a source per project folder), else to the first.
 */
export function parseCobertura(xml: string, exists: (file: string) => boolean = () => true): CoverageReport {
    const report: CoverageReport = new Map();
    if (!/<coverage\b/.test(xml)) {
        return report;
    }
    const sources = [...xml.matchAll(/<source>([\s\S]*?)<\/source>/g)].map(match => unescapeXml(match[1].trim())).filter(Boolean);
    const resolve = (name: string) => {
        if (isAbsolute(name)) {
            return path.normalize(name);
        }
        const candidates = sources.map(source => path.normalize(path.join(source, name)));
        return candidates.find(exists) ?? candidates[0] ?? path.normalize(name);
    };
    for (const match of xml.matchAll(/<class\b([^>]*?)(?:\/>|>([\s\S]*?)<\/class\s*>)/g)) {
        const name = attribute(match[1], 'filename');
        if (!name || !match[2]) {
            continue;
        }
        const file = resolve(name);
        const lines = report.get(file) ?? new Map<number, LineCoverage>();
        for (const line of match[2].matchAll(/<line\b([^>]*?)\/?>/g)) {
            const number = Number(attribute(line[1], 'number'));
            const hits = Number(attribute(line[1], 'hits') ?? 0);
            if (!Number.isInteger(number) || !Number.isFinite(hits)) {
                continue;
            }
            const condition = /\((\d+)\/(\d+)\)/.exec(attribute(line[1], 'condition-coverage') ?? '');
            const entry: LineCoverage = condition && Number(condition[2]) > 0
                ? { hits, branches: { covered: Number(condition[1]), total: Number(condition[2]) } }
                : { hits };
            // The same line per method and per class: once
            lines.set(number, combine(lines.get(number), entry, false));
        }
        report.set(file, lines);
    }
    return report;
}

/**
 * The union of reports (the target frameworks and projects of a run), as ReportGenerator merges them: a line in any
 * report is in the result, covered when any report ran it; its branches those of the report that covered most
 */
export function mergeCoverage(reports: readonly CoverageReport[]): CoverageReport {
    const merged: CoverageReport = new Map();
    for (const report of reports) {
        for (const [file, lines] of report) {
            const target = merged.get(file) ?? new Map<number, LineCoverage>();
            for (const [number, line] of lines) {
                target.set(number, combine(target.get(number), line, true));
            }
            merged.set(file, target);
        }
    }
    return merged;
}

/** A source file's lines, without their line endings (CRLF or LF) */
export function sourceLines(text: string): string[] {
    return text.split(/\r?\n/);
}

/** The columns of a line's code (1-based) in sourceLines, without its indentation; undefined for an empty or missing line */
export function statementSpan(lines: readonly string[], line: number): { start: number; end: number } | undefined {
    const content = lines[line - 1] ?? '';
    const end = content.trimEnd().length;
    return end > 0 ? { start: content.length - content.trimStart().length, end } : undefined;
}

/** Covered and coverable lines and branches of a file */
export function coverageCounts(lines: ReadonlyMap<number, LineCoverage>): { covered: number; total: number; branchesCovered: number; branches: number } {
    let covered = 0;
    let branchesCovered = 0;
    let branches = 0;
    for (const line of lines.values()) {
        covered += line.hits > 0 ? 1 : 0;
        branchesCovered += line.branches?.covered ?? 0;
        branches += line.branches?.total ?? 0;
    }
    return { covered, total: lines.size, branchesCovered, branches };
}
