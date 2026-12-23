// Edits of an SDK-style project file's own configurations and platforms (`<Configurations>`, `<Platforms>`), as the
// Configuration Manager's <New...> and <Edit...> of a project make them. Text edits: the rest of the file stays as it is.
//
// "Copy settings from" copies each PropertyGroup whose condition compares the configuration (or platform) with the source,
// e.g. `Condition="'$(Configuration)|$(Platform)'=='Debug|AnyCPU'"`, to a group for the new name right after it. Rename
// renames the name in those conditions too; remove drops the groups only for the removed one. Other conditions are left alone.
//
// Pure: no vscode, no fs.

import { t } from '../core/i18n';
import { findOccurrences, scanCsproj, unescapeXmlText, type CsprojScan } from './projectPropertyScanner';
import { isRefusal, setProperty } from './projectPropertyWriter';
import { applyEdits, lineEndWithTerminator, lineRange, type TextRange } from './xmlTextLines';

export type ConfigurationPart = 'configuration' | 'platform';

const DEFAULTS: Record<ConfigurationPart, string[]> = { configuration: ['Debug', 'Release'], platform: ['AnyCPU'] };
const TAG: Record<ConfigurationPart, string> = { configuration: 'Configurations', platform: 'Platforms' };
const PROPERTY: Record<ConfigurationPart, string> = { configuration: '$(Configuration)', platform: '$(Platform)' };

/** How the solution (and the grid) spells a project platform: MSBuild's AnyCPU is "Any CPU" there */
export function displayName(part: ConfigurationPart, name: string): string {
    return part === 'platform' && /^any\s*cpu$/i.test(name.trim()) ? 'Any CPU' : name.trim();
}

/** How the project file spells it */
function msbuildName(part: ConfigurationPart, name: string): string {
    return part === 'platform' ? name.trim().replace(/\s+/g, '') : name.trim();
}

/** Names compare without case, and for platforms without spaces (Any CPU is AnyCPU) */
export function sameName(part: ConfigurationPart, a: string, b: string): boolean {
    return msbuildName(part, a).toLowerCase() === msbuildName(part, b).toLowerCase();
}

/** The list as the file spells it, or the defaults MSBuild uses when the file declares none */
function declaredRaw(scan: CsprojScan, part: ConfigurationPart): { names: string[]; editable: boolean } {
    const occurrences = findOccurrences(scan, TAG[part]).filter(occurrence => !occurrence.inItemBlock);
    if (occurrences.length === 0) {
        return { names: DEFAULTS[part], editable: true };
    }
    const unconditional = occurrences.filter(occurrence => !occurrence.conditioned && occurrence.groupIndex !== -1);
    const effective = unconditional[unconditional.length - 1];
    if (!effective || effective.shape === 'multiLine' || effective.shape === 'cdata') {
        return { names: DEFAULTS[part], editable: false };
    }
    const names = unescapeXmlText(effective.rawValue ?? '').split(';').map(name => name.trim()).filter(Boolean);
    return { names: names.length > 0 ? names : DEFAULTS[part], editable: true };
}

/** The configurations and platforms the project file declares (the defaults when it declares none), platforms as the solution spells them */
export function declaredNames(text: string): { configurations: string[]; platforms: string[] } {
    const scan = scanCsproj(text);
    const list = (part: ConfigurationPart) => [...new Set(declaredRaw(scan, part).names.map(name => displayName(part, name)))];
    return { configurations: list('configuration'), platforms: list('platform') };
}

/** Whether the project file's own list can be written: false when it is set under a condition or over several lines */
export function canEditNames(text: string, part: ConfigurationPart): boolean {
    return declaredRaw(scanCsproj(text), part).editable;
}

export function validProjectName(name: string): string {
    const trimmed = name.trim();
    if (!trimmed || /[|"<>&;'$()%]/.test(trimmed)) {
        throw new Error(t('"{0}" is an invalid name: it must not be empty or contain | " < > & ; \' $ ( ) %', name));
    }
    return trimmed;
}

function writeList(text: string, scan: CsprojScan, part: ConfigurationPart, names: string[]): string {
    if (!declaredRaw(scan, part).editable) {
        throw new Error(t(part === 'configuration'
            ? 'The project file declares <Configurations> under a condition or over several lines; edit it in the file.'
            : 'The project file declares <Platforms> under a condition or over several lines; edit it in the file.'));
    }
    const written = setProperty(text, TAG[part], names.join(';'));
    if (isRefusal(written.outcome)) {
        throw new Error(t(part === 'configuration'
            ? 'The project file declares <Configurations> under a condition or over several lines; edit it in the file.'
            : 'The project file declares <Platforms> under a condition or over several lines; edit it in the file.'));
    }
    return written.text;
}

function ensureAbsent(names: string[], part: ConfigurationPart, name: string): void {
    if (names.some(existing => sameName(part, existing, name))) {
        throw new Error(t(part === 'configuration' ? 'The project already has the configuration "{0}"' : 'The project already has the platform "{0}"', displayName(part, name)));
    }
}

const CONDITION = /^(\s*'([^']*)'\s*==\s*')([^']*)('\s*)$/;

/**
 * The condition with `from` replaced by `to` where it compares the configuration (or platform), or undefined when it
 * does not compare it with `from`. Only `'<properties>' == '<values>'` with `|` between the parts is understood.
 */
export function renameInCondition(condition: string, part: ConfigurationPart, from: string, to: string): string | undefined {
    const match = CONDITION.exec(condition);
    if (!match) {
        return undefined;
    }
    const properties = match[2].split('|').map(property => property.trim().toLowerCase());
    const values = match[3].split('|');
    const index = properties.indexOf(PROPERTY[part].toLowerCase());
    if (index < 0 || properties.length !== values.length || !sameName(part, values[index], from)) {
        return undefined;
    }
    values[index] = values[index].replace(values[index].trim(), msbuildName(part, to));
    return `${match[1]}${values.join('|')}${match[4]}`;
}

/** The text of a group's whole lines (when nothing else is on them), else the group itself */
function wholeLines(scan: CsprojScan, groupIndex: number): TextRange {
    const group = scan.groups[groupIndex];
    const open = lineRange(scan.model, group.openLine);
    const close = lineRange(scan.model, group.closeLine);
    const alone = scan.model.text.slice(open.start, group.range.start).trim() === '' && scan.model.text.slice(group.range.end, close.end).trim() === '';
    return alone ? { start: open.start, end: lineEndWithTerminator(scan.model, group.closeLine) } : group.range;
}

/** The PropertyGroups with a Condition of their own, with that condition */
function conditionedGroups(scan: CsprojScan): Array<{ index: number; condition: string }> {
    return scan.groups.flatMap((group, index) => group.condition !== undefined ? [{ index, condition: group.condition }] : []);
}

function groupCopies(scan: CsprojScan, part: ConfigurationPart, from: string, to: string): Array<{ range: TextRange; replacement: string }> {
    const groups = conditionedGroups(scan);
    const existing = new Set(groups.map(group => group.condition.replace(/\s+/g, '').toLowerCase()));
    const edits: Array<{ range: TextRange; replacement: string }> = [];
    for (const { index, condition } of groups) {
        const renamed = renameInCondition(condition, part, from, to);
        if (renamed === undefined || existing.has(renamed.replace(/\s+/g, '').toLowerCase())) {
            continue;
        }
        const group = scan.groups[index];
        const range = wholeLines(scan, index);
        const original = scan.model.text.slice(range.start, range.end);
        const openTag = scan.model.text.slice(group.range.start, group.body.start);
        const copy = original.replace(openTag, openTag.replace(condition, renamed));
        const alone = range.start !== group.range.start;
        edits.push({ range: { start: range.end, end: range.end }, replacement: alone ? copy : `${scan.model.newline}${copy}` });
    }
    return edits;
}

/** Adds `name` to the project's list; `copyFrom`: the existing one whose conditional property groups the new one gets copies of */
export function addProjectName(text: string, part: ConfigurationPart, name: string, copyFrom?: string): string {
    name = validProjectName(name);
    const scan = scanCsproj(text);
    const { names } = declaredRaw(scan, part);
    ensureAbsent(names, part, name);
    const copied = copyFrom ? applyEdits(text, groupCopies(scan, part, copyFrom, name)) : text;
    return writeList(copied, scanCsproj(copied), part, [...names, msbuildName(part, name)]);
}

export function renameProjectName(text: string, part: ConfigurationPart, from: string, to: string): string {
    to = validProjectName(to);
    const scan = scanCsproj(text);
    const { names } = declaredRaw(scan, part);
    if (!names.some(existing => sameName(part, existing, from))) {
        throw new Error(t(part === 'configuration' ? 'The project has no configuration "{0}"' : 'The project has no platform "{0}"', from));
    }
    if (!sameName(part, from, to)) {
        ensureAbsent(names, part, to);
    }
    // Every Condition attribute that compares the name, not only those of PropertyGroups (an ItemGroup's too)
    const edits: Array<{ range: TextRange; replacement: string }> = [];
    for (const match of scan.model.masked.matchAll(/\bCondition\s*=\s*(["'])/g)) {
        const quote = match[1];
        const start = match.index! + match[0].length;
        const end = scan.model.masked.indexOf(quote, start);
        if (end < 0) {
            continue;
        }
        const renamed = renameInCondition(text.slice(start, end), part, from, to);
        if (renamed !== undefined) {
            edits.push({ range: { start, end }, replacement: renamed });
        }
    }
    const renamed = applyEdits(text, edits);
    return writeList(renamed, scanCsproj(renamed), part, names.map(existing => sameName(part, existing, from) ? msbuildName(part, to) : existing));
}

export function removeProjectName(text: string, part: ConfigurationPart, name: string): string {
    const scan = scanCsproj(text);
    const { names } = declaredRaw(scan, part);
    if (!names.some(existing => sameName(part, existing, name))) {
        throw new Error(t(part === 'configuration' ? 'The project has no configuration "{0}"' : 'The project has no platform "{0}"', name));
    }
    if (names.length <= 1) {
        throw new Error(t(part === 'configuration' ? 'The last configuration of a project cannot be removed' : 'The last platform of a project cannot be removed'));
    }
    // The groups only for it: their condition names it (renaming it to anything would match)
    const edits = conditionedGroups(scan)
        .filter(({ condition }) => renameInCondition(condition, part, name, name) !== undefined)
        .map(({ index }) => ({ range: wholeLines(scan, index), replacement: '' }));
    const removed = applyEdits(text, edits);
    return writeList(removed, scanCsproj(removed), part, names.filter(existing => !sameName(part, existing, name)));
}
