// Text edits of a file's item in the project file, for the file Properties tab: Build Action and item metadata
// (Copy to Output Directory, Custom Tool, ...). Written like Visual Studio does in an SDK-style project:
// - a file the project file lists by itself (`<None Include="x.json" />`, a linked file) gets the metadata on that item;
// - a file an SDK glob (or a wildcard) includes gets an `Update` item: `<None Update="x.json"><CopyToOutputDirectory>...`;
// - a value set back to its default leaves the project file again, and so does an `Update` item left with nothing in it;
// - another Build Action moves the item: `<None Remove="x.json" />` + `<Content Include="x.json" />` (the metadata
//   moves along), and back again takes both out.
// Edits are on the text (the rest of the file keeps its formatting and comments), like ProjectFileEditor's.

import * as path from 'path';
import { ProjectFileEditor as Xml } from '../../../parsers/projectFileEditor';
import { resolveItem, sameFile } from './itemPaths';
import { escapeMsbuild } from './projectItemEdits';

export type ItemAttribute = 'Include' | 'Update' | 'Remove';

/** An item element of the project file that names exactly the file (one path, no wildcard or property) */
export interface FileItemElement {
    readonly itemType: string;
    readonly attribute: ItemAttribute;
    readonly start: number;
    /** After the closing tag (or the `/>`) */
    readonly end: number;
    /** After the opening tag's `>` */
    readonly openEnd: number;
    readonly selfClosing: boolean;
    /** A Condition on the item, or the item is in a conditioned ItemGroup or a Choose: not edited here */
    readonly conditioned: boolean;
}

/** One metadata value of an item: an attribute (`CopyToOutputDirectory="Always"`) or a child element */
export interface MetadataEntry {
    readonly name: string;
    readonly value: string;
    readonly kind: 'attribute' | 'child';
    /** The attribute with its leading whitespace, or the whole child element */
    readonly start: number;
    readonly end: number;
    readonly conditioned: boolean;
}

// Opening tag of an element; attribute values may contain '>'
const OPEN_TAG_RE = /<([A-Za-z_][\w.-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
const ATTRIBUTE_RE = /(\s+)([A-Za-z_][\w.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
// Attributes of an item that are not metadata
const NOT_METADATA = new Set(['include', 'update', 'remove', 'exclude', 'condition', 'keepmetadata', 'removemetadata', 'keepduplicates', 'matchonmetadata', 'matchonmetadataoptions', 'label']);

function attributeOf(attributes: string, name: string): string | undefined {
    const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
    return match ? match[1] ?? match[2] : undefined;
}

/** The single path an item value names, or undefined for a list, a wildcard or a property/item reference */
function singlePath(value: string): string | undefined {
    const entries = value.split(';').map(entry => entry.trim()).filter(Boolean);
    if (entries.length !== 1 || /[*?]|\$\(|@\(|%\(/.test(entries[0])) {
        return undefined;
    }
    return entries[0];
}

/** The project file's items that name exactly `file` (outside comments and targets), in document order */
export function findFileItems(content: string, projectDir: string, file: string): FileItemElement[] {
    const ignored = Xml.ignoredRanges(content);
    const result: FileItemElement[] = [];
    for (const match of content.matchAll(OPEN_TAG_RE)) {
        const start = match.index!;
        if (Xml.inRanges(ignored, start)) {
            continue;
        }
        const attributes = match[2];
        const attribute = (['Include', 'Update', 'Remove'] as const).find(name => attributeOf(attributes, name) !== undefined);
        if (!attribute) {
            continue;
        }
        const single = singlePath(Xml.unescape(attributeOf(attributes, attribute)!));
        if (!single || !sameFile(resolveItem(projectDir, single), file)) {
            continue;
        }
        const openEnd = start + match[0].length;
        const selfClosing = match[3] === '/';
        let end = openEnd;
        if (!selfClosing) {
            const closing = new RegExp(`</${match[1].replace(/\./g, '\\.')}\\s*>`, 'g');
            closing.lastIndex = openEnd;
            const close = closing.exec(content);
            if (!close) {
                continue;
            }
            end = close.index + close[0].length;
        }
        const conditioned = attributeOf(attributes, 'Condition') !== undefined || !Xml.inPlainItemGroup(content, start);
        result.push({ itemType: match[1], attribute, start, end, openEnd, selfClosing, conditioned });
    }
    return result;
}

/** The metadata of an item element: its attributes (but Include, Condition, ...) and its child elements */
export function metadataOf(content: string, element: FileItemElement): MetadataEntry[] {
    const entries: MetadataEntry[] = [];
    const tagNameEnd = content.indexOf(element.itemType, element.start) + element.itemType.length;
    const attributes = content.slice(tagNameEnd, element.openEnd);
    for (const match of attributes.matchAll(ATTRIBUTE_RE)) {
        if (NOT_METADATA.has(match[2].toLowerCase())) {
            continue;
        }
        const start = tagNameEnd + match.index!;
        entries.push({ name: match[2], value: Xml.unescape(match[3] ?? match[4]), kind: 'attribute', start, end: start + match[0].length, conditioned: false });
    }
    if (!element.selfClosing) {
        const closeStart = content.lastIndexOf('</', element.end);
        const ignored = Xml.ignoredRanges(content);
        const children = /<([A-Za-z_][\w.-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/\1\s*>)/g;
        children.lastIndex = element.openEnd;
        let child: RegExpExecArray | null;
        while ((child = children.exec(content)) && child.index < closeStart) {
            if (Xml.inRanges(ignored, child.index)) {
                continue;
            }
            entries.push({
                name: child[1],
                value: Xml.unescape((child[3] ?? '').trim()),
                kind: 'child',
                start: child.index,
                end: child.index + child[0].length,
                conditioned: attributeOf(child[2], 'Condition') !== undefined,
            });
        }
    }
    return entries;
}

/** The item path of a file as Visual Studio writes it: relative to the project folder, backslashes, MSBuild-escaped */
export function itemValue(projectDir: string, file: string): string {
    return escapeMsbuild(path.relative(projectDir, file).replace(/\//g, '\\'));
}

const newlineOf = (content: string) => content.includes('\r\n') ? '\r\n' : '\n';
const lineStartOf = (content: string, index: number) => content.lastIndexOf('\n', index - 1) + 1;

/** Sets (or adds) one metadata value on the element; `content` must be the text the element was found in */
function setOnElement(content: string, element: FileItemElement, name: string, value: string): string {
    const existing = metadataOf(content, element).filter(entry => !entry.conditioned && entry.name.toLowerCase() === name.toLowerCase()).pop();
    if (existing?.kind === 'attribute') {
        const text = content.slice(existing.start, existing.end).replace(/=\s*(?:"[^"]*"|'[^']*')$/, `="${Xml.escape(value)}"`);
        return content.slice(0, existing.start) + text + content.slice(existing.end);
    }
    if (existing) {
        return content.slice(0, existing.start) + `<${existing.name}>${Xml.escape(value)}</${existing.name}>` + content.slice(existing.end);
    }
    const nl = newlineOf(content);
    const indent = Xml.lineIndent(content, element.start);
    const unit = Xml.indentUnit(content);
    const child = `<${name}>${Xml.escape(value)}</${name}>`;
    if (element.selfClosing) {
        // `<None Include="x" />` -> block form with the child
        const open = content.slice(element.start, element.end).replace(/\s*\/>$/, '>');
        return content.slice(0, element.start) + open + nl + indent + unit + child + nl + indent + `</${element.itemType}>` + content.slice(element.end);
    }
    const closeStart = content.lastIndexOf('</', element.end);
    const closeLineStart = lineStartOf(content, closeStart);
    if (content.slice(closeLineStart, closeStart).trim() === '') {
        // The closing tag has a line of its own: the child goes on a line above it
        return content.slice(0, closeLineStart) + indent + unit + child + nl + content.slice(closeLineStart);
    }
    return content.slice(0, closeStart) + nl + indent + unit + child + nl + indent + content.slice(closeStart);
}

/** Takes the metadata value off the element; an element left without content becomes self-closing */
function removeFromElement(content: string, element: FileItemElement, name: string): string {
    const entries = metadataOf(content, element).filter(entry => !entry.conditioned && entry.name.toLowerCase() === name.toLowerCase());
    let result = content;
    for (const entry of entries.reverse()) {
        result = entry.kind === 'attribute'
            ? result.slice(0, entry.start) + result.slice(entry.end)
            : Xml.deleteElement(result, entry.start, entry.end);
    }
    return result;
}

/** Re-finds the file's items after an edit moved the offsets */
function itemsAfter(content: string, projectDir: string, file: string, itemType: string, attributes: readonly ItemAttribute[]): FileItemElement[] {
    return findFileItems(content, projectDir, file)
        .filter(element => element.itemType === itemType && attributes.includes(element.attribute) && !element.conditioned);
}

/** `Update` items of the file left with no metadata are deleted; `Include` items left with no children become self-closing */
function tidy(content: string, projectDir: string, file: string, itemType: string): string {
    let result = content;
    for (const element of itemsAfter(result, projectDir, file, itemType, ['Include', 'Update']).reverse()) {
        if (element.selfClosing) {
            if (element.attribute === 'Update' && metadataOf(result, element).length === 0) {
                result = Xml.deleteElement(result, element.start, element.end);
            }
            continue;
        }
        const closeStart = result.lastIndexOf('</', element.end);
        if (result.slice(element.openEnd, closeStart).trim() !== '') {
            continue;
        }
        if (element.attribute === 'Update' && metadataOf(result, element).length === 0) {
            result = Xml.deleteElement(result, element.start, element.end);
        } else {
            const open = result.slice(element.start, element.openEnd).replace(/\s*>$/, ' />');
            result = result.slice(0, element.start) + open + result.slice(element.end);
        }
    }
    return result;
}

/**
 * Sets one metadata value of the file's item of type `itemType`; `value` undefined takes it out of the project file
 * (from the file's own item and its `Update` items; an `Update` item left empty goes too). A value is written where the
 * project file already declares it, else on the file's own `Include`, else on an `Update` item of the file, else in a
 * new `Update` item at the end of the items.
 */
export function setItemMetadata(content: string, projectDir: string, file: string, itemType: string, name: string, value: string | undefined): string {
    const elements = itemsAfter(content, projectDir, file, itemType, ['Include', 'Update']);
    if (value === undefined) {
        let result = content;
        for (const element of [...elements].reverse()) {
            result = removeFromElement(result, element, name);
        }
        return tidy(result, projectDir, file, itemType);
    }
    const declaring = elements.filter(element => metadataOf(content, element).some(entry => !entry.conditioned && entry.name.toLowerCase() === name.toLowerCase())).pop();
    const target = declaring
        ?? elements.filter(element => element.attribute === 'Include').pop()
        ?? elements.filter(element => element.attribute === 'Update').pop();
    if (target) {
        return setOnElement(content, target, name, value);
    }
    const unit = Xml.indentUnit(content);
    return Xml.appendToLastItemGroup(content, indent => [
        `${indent}<${itemType} Update="${Xml.escape(itemValue(projectDir, file))}">`,
        `${indent}${unit}<${name}>${Xml.escape(value)}</${name}>`,
        `${indent}</${itemType}>`,
    ]);
}

/** Where the file is before a Build Action change, as MSBuild evaluated it */
export interface ItemTypeChange {
    readonly from: string;
    readonly to: string;
    /** MSBuild also lists the file under `to` already (another glob includes it): no `Include` then, only an `Update` for the metadata */
    readonly alreadyInTarget?: boolean;
}

/**
 * Visual Studio's Build Action change. The file's own `Include` becomes an item of the new type where it is, its
 * `Update` items of the old type go (their metadata moves to the new item); a file the old type has from a glob gets a
 * `Remove` of it. In the new type a `Remove` of the file is taken out (the glob brings the file back, an `Update`
 * carries the metadata), else the file gets an `Include`.
 */
export function changeItemType(content: string, projectDir: string, file: string, change: ItemTypeChange): string {
    const { from, to } = change;
    if (from === to) {
        return content;
    }
    const own = itemsAfter(content, projectDir, file, from, ['Include', 'Update']);
    // The metadata in document order: a later item's value wins, the form (attribute or child) is kept
    const metadata = new Map<string, MetadataEntry>();
    for (const element of own) {
        for (const entry of metadataOf(content, element)) {
            if (!entry.conditioned) {
                metadata.delete(entry.name.toLowerCase());
                metadata.set(entry.name.toLowerCase(), entry);
            }
        }
    }
    const hadInclude = own.some(element => element.attribute === 'Include');
    const removesOfTarget = itemsAfter(content, projectDir, file, to, ['Remove']);
    const inTarget = removesOfTarget.length > 0 || change.alreadyInTarget === true;
    // The file's own Include becomes the new item where it is (Visual Studio renames the element)
    const inPlace = hadInclude && !inTarget ? own.filter(element => element.attribute === 'Include').pop() : undefined;
    const value = Xml.escape(itemValue(projectDir, file));
    const entries = [...metadata.values()];
    const attributes = entries.filter(entry => entry.kind === 'attribute').map(entry => ` ${entry.name}="${Xml.escape(entry.value)}"`).join('');
    const children = entries.filter(entry => entry.kind === 'child');
    const unit = Xml.indentUnit(content);
    const item = (indent: string, attribute: 'Include' | 'Update', written = `"${value}"`) => children.length === 0
        ? [`${indent}<${to} ${attribute}=${written}${attributes} />`]
        : [
            `${indent}<${to} ${attribute}=${written}${attributes}>`,
            ...children.map(entry => `${indent}${unit}<${entry.name}>${Xml.escape(entry.value)}</${entry.name}>`),
            `${indent}</${to}>`,
        ];
    let result = content;
    for (const element of [...own].reverse()) {
        if (element === inPlace) {
            // The path as the user wrote it
            const written = /\bInclude\s*=\s*("[^"]*"|'[^']*')/.exec(content.slice(element.start, element.openEnd))![1];
            const indent = Xml.lineIndent(content, element.start);
            const text = item(indent, 'Include', written).join(newlineOf(content)).slice(indent.length);
            result = result.slice(0, element.start) + text + result.slice(element.end);
        } else {
            result = Xml.deleteElement(result, element.start, element.end);
        }
    }
    if (inPlace) {
        return result;
    }
    for (const element of [...itemsAfter(result, projectDir, file, to, ['Remove'])].reverse()) {
        result = Xml.deleteElement(result, element.start, element.end);
    }
    const lines = (indent: string) => [
        ...(hadInclude ? [] : [`${indent}<${from} Remove="${value}" />`]),
        ...(inTarget ? (entries.length > 0 ? item(indent, 'Update') : []) : item(indent, 'Include')),
    ];
    if (lines('').length === 0) {
        return result;
    }
    return Xml.appendToLastItemGroup(result, lines);
}
