// Pre-build and post-build events (Project Properties > Build > Events), read and written the way Visual Studio does.
//
// Visual Studio writes an SDK-style project's events as targets before `</Project>`:
//   <Target Name="PreBuild" BeforeTargets="PreBuildEvent"><Exec Command="…" /></Target>
//   <Target Name="PostBuild" AfterTargets="PostBuildEvent"><Exec Command="…" /></Target>
// with several lines in one Command, the line breaks encoded as `&#xD;&#xA;`. Older projects use the
// `PreBuildEvent`/`PostBuildEvent` properties; a project that has the property keeps it. What a single Command
// cannot represent (a Condition, several tasks, a target and a property both with a command) is read only.
//
// Edits are text edits (the rest of the file stays as it is), like projectPropertyWriter. Pure: no vscode, no fs.

import type { BuildEventKind, BuildEventStatus } from '../types/projectProperties';
import { applyEdits, leadingIndent, lineEndWithTerminator, lineIndexAt, lineRange, lineText, type TextRange } from './xmlTextLines';
import { escapeXmlText, findOccurrences, scanCsproj, unescapeXmlText, type CsprojScan, type PropertyOccurrence } from './projectPropertyScanner';
import { isRefusal, removeProperty } from './projectPropertyWriter';

export type BuildEventWriteOutcome = 'updated' | 'inserted' | 'removed' | 'unchanged' | 'refusedConditioned' | 'refusedComplex' | 'refusedMalformed';

export interface BuildEventWriteResult {
    outcome: BuildEventWriteOutcome;
    /** Byte-identical to the input for `unchanged` and every `refused*` outcome */
    text: string;
    blockingConditions?: string[];
    /** 0-based line of the target or property written or refused */
    line?: number;
}

const ATTRIBUTES = `((?:"[^"]*"|'[^']*'|[^>"'])*?)`;
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const shape = (kind: BuildEventKind) => kind === 'pre'
    ? { name: 'PreBuild', hook: 'BeforeTargets', hookValue: 'PreBuildEvent', property: 'PreBuildEvent' }
    : { name: 'PostBuild', hook: 'AfterTargets', hookValue: 'PostBuildEvent', property: 'PostBuildEvent' };

interface Attribute {
    name: string;
    value: string;
    /** The value's extent in the text, without the quotes */
    range: TextRange;
    quote: '"' | "'";
}

/** The attributes of a tag; `offset` is where `attributes` starts in the text */
function attributesOf(attributes: string, offset: number): Attribute[] {
    return [...attributes.matchAll(ATTRIBUTE)].map(match => {
        const quoted = match[2] !== undefined;
        const value = quoted ? match[2] : match[3];
        const valueStart = offset + (match.index ?? 0) + match[0].length - value.length - 1;
        return { name: match[1], value, range: { start: valueStart, end: valueStart + value.length }, quote: quoted ? '"' : "'" };
    });
}

const attribute = (attributes: Attribute[], name: string) => attributes.find(entry => entry.name.toLowerCase() === name.toLowerCase());

/** The command as the field shows it: entities decoded, lines separated by \n */
const decode = (raw: string) => unescapeXmlText(raw).replace(/\r\n?/g, '\n').trim();

/** Visual Studio's encoding of a Command attribute: one line, breaks as &#xD;&#xA; */
function encodeAttribute(command: string, quote: '"' | "'"): string {
    const escaped = escapeXmlText(command).replace(quote === '"' ? /"/g : /'/g, quote === '"' ? '&quot;' : '&apos;');
    return escaped.replace(/\r?\n/g, '&#xD;&#xA;').replace(/\t/g, '&#x9;');
}

interface TargetMatch {
    range: TextRange;
    line: number;
    endLine: number;
    status: BuildEventStatus;
    /** The Command attribute of the target's one Exec, when it can be edited */
    command?: Attribute;
}

/** The target named PreBuild/PostBuild (the last one, as MSBuild keeps the last definition of a name) */
function findTarget(scan: CsprojScan, kind: BuildEventKind): TargetMatch | undefined {
    const { model } = scan;
    const { name, hook, hookValue } = shape(kind);
    const opens = new RegExp(`<Target(?=[\\s/>])${ATTRIBUTES}(\\/?)>`, 'gi');
    const targets: TargetMatch[] = [];
    let open: RegExpExecArray | null;
    while ((open = opens.exec(model.masked)) !== null) {
        const start = open.index;
        const openEnd = start + open[0].length;
        const attributes = attributesOf(open[1], start + '<Target'.length);
        const close = /<\/Target\s*>/gi;
        close.lastIndex = openEnd;
        const closeMatch = open[2] === '/' ? null : close.exec(model.masked);
        const end = closeMatch ? closeMatch.index + closeMatch[0].length : openEnd;
        opens.lastIndex = end;
        if (attribute(attributes, 'Name')?.value.trim().toLowerCase() !== name.toLowerCase()) {
            continue;
        }
        const line = lineIndexAt(model, start);
        const base = { range: { start, end }, line, endLine: lineIndexAt(model, Math.max(start, end - 1)) };
        // Comments are blanked inside already; their delimiters too, keeping the offsets
        const body = closeMatch ? model.masked.slice(openEnd, closeMatch.index).replace(/<!--|-->/g, mark => ' '.repeat(mark.length)) : '';
        const exec = new RegExp(`^\\s*<Exec(?=[\\s/>])${ATTRIBUTES}(?:\\/>|>\\s*<\\/Exec\\s*>)\\s*$`, 'i').exec(body);
        const execAttributes = exec ? attributesOf(exec[1], openEnd + body.indexOf('<Exec') + '<Exec'.length) : [];
        const commandAttribute = attribute(execAttributes, 'Command');
        const command = commandAttribute ? decode(model.text.slice(commandAttribute.range.start, commandAttribute.range.end)) : '';
        const conditions = [attribute(attributes, 'Condition'), attribute(execAttributes, 'Condition')]
            .filter((entry): entry is Attribute => entry !== undefined).map(entry => entry.value);
        const onlyKnown = attributes.every(entry => ['name', hook.toLowerCase(), 'condition'].includes(entry.name.toLowerCase()));
        const hooked = attribute(attributes, hook)?.value.trim().toLowerCase() === hookValue.toLowerCase();
        if (!commandAttribute || !onlyKnown || !hooked) {
            targets.push({ ...base, status: { command, form: 'target', line, readOnly: 'complex' } });
        } else if (conditions.length > 0) {
            targets.push({ ...base, status: { command, form: 'target', line, readOnly: 'conditioned', conditions } });
        } else {
            targets.push({ ...base, status: { command, form: 'target', line }, command: commandAttribute });
        }
    }
    if (targets.length > 1) {
        const last = targets[targets.length - 1];
        return { ...last, status: { command: last.status.command, form: 'target', line: last.line, readOnly: 'complex' }, command: undefined };
    }
    return targets[0];
}

interface PropertyMatch {
    status: BuildEventStatus;
    /** The unconditional declaration to edit */
    occurrence?: PropertyOccurrence;
}

/** The PreBuildEvent/PostBuildEvent property; undefined when it is not declared or declared empty */
function findProperty(scan: CsprojScan, kind: BuildEventKind): PropertyMatch | undefined {
    const occurrences = findOccurrences(scan, shape(kind).property).filter(occurrence => !occurrence.inItemBlock);
    const valueOf = (occurrence: PropertyOccurrence) => occurrence.shape === 'selfClosing' ? '' : decode(occurrence.rawValue ?? '');
    const unconditional = occurrences.filter(occurrence => !occurrence.conditioned && occurrence.groupIndex !== -1);
    if (unconditional.length > 0) {
        const effective = unconditional[unconditional.length - 1];
        const command = valueOf(effective);
        if (command === '') {
            return undefined;
        }
        return effective.shape === 'cdata'
            ? { status: { command, form: 'property', line: effective.line, readOnly: 'cdata' } }
            : { status: { command, form: 'property', line: effective.line }, occurrence: effective };
    }
    const conditioned = occurrences.filter(occurrence => occurrence.conditioned && valueOf(occurrence) !== '');
    if (conditioned.length > 0) {
        const last = conditioned[conditioned.length - 1];
        return { status: { command: valueOf(last), form: 'property', line: last.line, readOnly: 'conditioned', conditions: [...new Set(conditioned.flatMap(entry => entry.conditions))] } };
    }
    return undefined;
}

function find(scan: CsprojScan, kind: BuildEventKind): { status: BuildEventStatus; target?: TargetMatch; property?: PropertyMatch } {
    const target = findTarget(scan, kind);
    const property = findProperty(scan, kind);
    if (target && property) {
        // Both run: the PostBuildEvent target runs the property, and the PostBuild target after it
        return { status: { command: target.status.command, form: 'target', line: target.line, readOnly: 'both' }, target, property };
    }
    return { status: target?.status ?? property?.status ?? { command: '', form: 'none' }, target, property };
}

/** The pre-build or post-build event of a project file's text */
export function readBuildEvent(text: string, kind: BuildEventKind): BuildEventStatus {
    return find(scanCsproj(text), kind).status;
}

/**
 * Sets the event's command (lines separated by \n): rewrites the target's Command or the property's value, adds
 * Visual Studio's target when there is neither, removes the target or property when `command` is empty.
 */
export function setBuildEvent(text: string, kind: BuildEventKind, command: string): BuildEventWriteResult {
    const wanted = command.replace(/\r\n?/g, '\n').trim();
    const scan = scanCsproj(text);
    if (scan.malformed) {
        return { outcome: 'refusedMalformed', text };
    }
    const { status, target, property } = find(scan, kind);
    if (status.readOnly) {
        return status.readOnly === 'conditioned'
            ? { outcome: 'refusedConditioned', text, line: status.line, blockingConditions: [...(status.conditions ?? [])] }
            : { outcome: 'refusedComplex', text, line: status.line };
    }
    if (status.command === wanted) {
        return { outcome: 'unchanged', text, line: status.line };
    }
    if (target?.command) {
        return wanted === ''
            ? { outcome: 'removed', text: applyEdits(text, [{ range: targetRemovalRange(scan, target), replacement: '' }]), line: target.line }
            : { outcome: 'updated', text: applyEdits(text, [{ range: target.command.range, replacement: encodeAttribute(wanted, target.command.quote) }]), line: target.line };
    }
    if (property?.occurrence) {
        return writeProperty(scan, kind, property.occurrence, wanted);
    }
    return insertTarget(scan, kind, wanted);
}

function writeProperty(scan: CsprojScan, kind: BuildEventKind, occurrence: PropertyOccurrence, command: string): BuildEventWriteResult {
    const { model } = scan;
    if (command !== '') {
        const value = escapeXmlText(command).replace(/\n/g, model.newline);
        const element = occurrence.shape === 'selfClosing'
            ? { range: occurrence.range, replacement: `<${occurrence.tagAsWritten}${occurrence.attributes.replace(/\s+$/, '')}>${value}</${occurrence.tagAsWritten}>` }
            : { range: occurrence.value as TextRange, replacement: value };
        return { outcome: 'updated', text: applyEdits(model.text, [element]), line: occurrence.line };
    }
    // A value over several lines is emptied first, so the element is on one line and goes with its line
    const single = occurrence.value ? applyEdits(model.text, [{ range: occurrence.value, replacement: '' }]) : model.text;
    const removed = removeProperty(single, shape(kind).property);
    return isRefusal(removed.outcome)
        ? { outcome: 'refusedMalformed', text: model.text, line: occurrence.line }
        : { outcome: 'removed', text: removed.text, line: occurrence.line };
}

const blank = (scan: CsprojScan, line: number) => line >= 0 && line < scan.model.lineStarts.length && lineText(scan.model, line).trim() === '';

/** Before `</Project>`, set off by a blank line, indented like the project's other elements */
function insertTarget(scan: CsprojScan, kind: BuildEventKind, command: string): BuildEventWriteResult {
    const { model } = scan;
    const { name, hook, hookValue } = shape(kind);
    const closeLine = scan.projectCloseLine;
    const indent = scan.groups[0]?.indent ?? `${leadingIndent(lineText(model, closeLine))}  `;
    // One level of the file deeper: a group sits one level below <Project>, so its indent is the file's unit (a tab, 4 spaces)
    const unit = scan.groups[0]?.indent || '  ';
    const nl = model.newline;
    const target = [
        `${indent}<Target Name="${name}" ${hook}="${hookValue}">`,
        `${indent}${unit}<Exec Command="${encodeAttribute(command, '"')}" />`,
        `${indent}</Target>`,
    ].join(nl);
    const beforeClose = model.text.slice(model.lineStarts[closeLine], scan.projectCloseOffset);
    if (beforeClose.trim() !== '') {
        // `</Project>` shares its line with other content
        return { outcome: 'inserted', text: applyEdits(model.text, [{ range: { start: scan.projectCloseOffset, end: scan.projectCloseOffset }, replacement: `${nl}${target}${nl}` }]), line: closeLine + 1 };
    }
    // After a blank line the target gets one after it too: removing it then removes the blank line before it
    const previousBlank = blank(scan, closeLine - 1);
    const block = previousBlank ? `${target}${nl}${nl}` : `${nl}${target}${nl}`;
    const at = model.lineStarts[closeLine];
    return { outcome: 'inserted', text: applyEdits(model.text, [{ range: { start: at, end: at }, replacement: block }]), line: previousBlank ? closeLine : closeLine + 1 };
}

/** The target's lines, with the blank line before it (the reverse of insertTarget) */
function targetRemovalRange(scan: CsprojScan, target: TargetMatch): TextRange {
    const { model } = scan;
    const first = lineRange(model, target.line);
    const last = lineRange(model, target.endLine);
    const alone = model.text.slice(first.start, target.range.start).trim() === '' && model.text.slice(target.range.end, last.end).trim() === '';
    if (!alone) {
        return target.range;
    }
    const startLine = blank(scan, target.line - 1) ? target.line - 1 : target.line;
    return { start: model.lineStarts[startLine], end: lineEndWithTerminator(model, target.endLine) };
}
