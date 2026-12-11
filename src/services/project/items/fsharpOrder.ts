import * as path from 'path';
import { ProjectFileEditor as Xml } from '../../../parsers/projectFileEditor';
import { isBelow, resolveItem, sameFile } from './itemPaths';
import { escapeMsbuild } from './projectItemEdits';

/**
 * F# compile order, Visual Studio's way. In F# the `<Compile Include>` items of the project file are the compile order
 * (a file sees only what the files above it define), and the F# SDK has no default items at all (`EnableDefaultCompileItems`
 * and `EnableDefaultNoneItems` are false): every file is written into the project file. The edits here work on the text
 * of the project file and keep the rest of it as it is.
 */

/** Where a new item goes: right above or below the clicked item, or after the last item of the folder (the project's folder: of the project) */
export type Placement = { readonly position: 'above' | 'below'; readonly anchor: string } | { readonly position: 'end'; readonly folder: string };

/** A tree node for orderByCompile: a file (with the files nested under it) or a folder */
export interface OrderedNode { readonly path: string; readonly isFolder: boolean; readonly nested?: readonly string[] }

const COMPILE_EXTENSIONS = ['.fs', '.fsi', '.ml', '.mli'];

export const isFsharpProject = (projectPath: string): boolean => path.extname(projectPath).toLowerCase() === '.fsproj';

/** The item type Visual Studio gives a new file in an F# project: source and signature files are compiled, the rest (scripts too) is None */
export const fsharpItemType = (file: string): 'Compile' | 'None' =>
    COMPILE_EXTENSIONS.includes(path.extname(file).toLowerCase()) ? 'Compile' : 'None';

interface Element {
    readonly itemType: string;
    readonly value: string;
    readonly start: number;
    readonly end: number;
    /** The file the Include names */
    readonly file: string;
    /** Where the tree shows it: the `Link` path of a linked file, else the file */
    readonly shown: string;
}

const LINK_ATTRIBUTE = /\bLink\s*=\s*(?:"([^"]*)"|'([^']*)')/;
const LINK_ELEMENT = /<Link>\s*([^<]*?)\s*<\/Link\s*>/;

/** The Include items (wildcards left out: they have no place of their own), optionally of one type, in document order */
function elements(content: string, projectDir: string, itemType?: string): Element[] {
    return Xml.findItemElements(content, 'Include')
        .filter(item => (!itemType || item.itemType === itemType) && !/[*?]/.test(item.value))
        .map(item => {
            const text = content.slice(item.start, item.end);
            const openTag = text.slice(0, text.indexOf('>') + 1);
            const link = LINK_ATTRIBUTE.exec(openTag) ?? LINK_ELEMENT.exec(text);
            const linkValue = link ? Xml.unescape(link[1] ?? link[2] ?? '') : '';
            const file = resolveItem(projectDir, item.value);
            return { ...item, file, shown: linkValue ? resolveItem(projectDir, linkValue) : file };
        });
}

/** Whether `item` is `folder` or lies below it */
const within = (folder: string, item: string) => sameFile(folder, item) || isBelow(path.relative(folder, item));

/** The files of the Compile items as the tree shows them, in compile order */
export function compileOrderOf(content: string, projectDir: string): string[] {
    return elements(content, projectDir, 'Compile').map(element => element.shown);
}

/**
 * The children of `parentDir` that hold items of the order (a file, or a folder with files in it), in the order of their
 * first item, with the indices of their items: Visual Studio shows a folder where its first file is (#282)
 */
function siblings(order: readonly string[], parentDir: string): { readonly path: string; readonly indices: number[] }[] {
    const result: { path: string; indices: number[] }[] = [];
    order.forEach((item, index) => {
        const relative = path.relative(parentDir, item);
        if (!isBelow(relative)) {
            return;
        }
        const child = path.join(parentDir, relative.split(path.sep)[0]);
        const known = result.find(sibling => sameFile(sibling.path, child));
        if (known) {
            known.indices.push(index);
        } else {
            result.push({ path: child, indices: [index] });
        }
    });
    return result;
}

/** Whether the file is compiled, or the folder holds compiled files: such a node has its place in the compile order */
export function inCompileOrder(order: readonly string[], target: string): boolean {
    return siblings(order, path.dirname(target)).some(sibling => sameFile(sibling.path, target));
}

/** Whether Move Up and Move Down apply: a file or folder moves among the items of its own folder, as in Visual Studio */
export function moveAvailability(order: readonly string[], target: string): { up: boolean; down: boolean } {
    const list = siblings(order, path.dirname(target));
    const index = list.findIndex(sibling => sameFile(sibling.path, target));
    return { up: index > 0, down: index >= 0 && index < list.length - 1 };
}

/**
 * The order after the move, as indices into `order`; undefined at the ends. Moving down is the next sibling moving up:
 * the items of the moving one go right before the first item of the one above it, everything else keeps its order.
 */
function movedOrder(order: readonly string[], target: string, direction: 'up' | 'down'): number[] | undefined {
    const list = siblings(order, path.dirname(target));
    const index = list.findIndex(sibling => sameFile(sibling.path, target));
    const upper = direction === 'up' ? index - 1 : index;
    if (index < 0 || upper < 0 || upper + 1 >= list.length) {
        return undefined;
    }
    const moving = list[upper + 1].indices;
    const before = list[upper].indices[0];
    const result: number[] = [];
    for (let i = 0; i < order.length; i++) {
        if (i === before) {
            result.push(...moving);
        }
        if (!moving.includes(i)) {
            result.push(i);
        }
    }
    return result;
}

/**
 * Visual Studio's Move Up / Move Down: the Compile items of the file (or all of a folder's) change places with those of the
 * sibling above or below. The items keep their text (metadata included); each takes the place another one had, so the
 * ItemGroups, comments and the rest stay. Undefined when it is at that end of its folder.
 */
export function moveCompileItem(content: string, projectDir: string, target: string, direction: 'up' | 'down'): string | undefined {
    const items = elements(content, projectDir, 'Compile');
    const order = movedOrder(items.map(item => item.shown), target, direction);
    if (!order) {
        return undefined;
    }
    let result = '';
    let last = 0;
    items.forEach((slot, index) => {
        const item = items[order[index]];
        result += content.slice(last, slot.start) + content.slice(item.start, item.end);
        last = slot.end;
    });
    return result + content.slice(last);
}

/**
 * Writes the item of a new file into the F# project file: right above or below the clicked item (Add Above / Add Below), or
 * after the last Compile item of the folder (of the project when the folder has none), where Visual Studio puts a new file.
 * A file the project already lists is left alone.
 */
export function insertFsharpItem(content: string, projectDir: string, file: string, placement: Placement): string {
    const all = elements(content, projectDir);
    if (all.some(item => sameFile(item.file, file))) {
        return content;
    }
    const nl = content.includes('\r\n') ? '\r\n' : '\n';
    const value = escapeMsbuild(path.relative(projectDir, file).replace(/\//g, '\\'));
    const element = `<${fsharpItemType(file)} Include="${Xml.escape(value)}" />`;

    const anchor = placement.position === 'end' ? undefined
        : all.find(item => item.itemType === 'Compile' && sameFile(item.shown, placement.anchor)) ?? all.find(item => sameFile(item.shown, placement.anchor));
    if (anchor) {
        const indent = Xml.lineIndent(content, anchor.start);
        return placement.position === 'above'
            ? content.slice(0, anchor.start) + element + nl + indent + content.slice(anchor.start)
            : content.slice(0, anchor.end) + nl + indent + element + content.slice(anchor.end);
    }
    const folder = placement.position === 'end' ? placement.folder : path.dirname(placement.anchor);
    const compiled = all.filter(item => item.itemType === 'Compile');
    const last = compiled.filter(item => within(folder, item.shown)).pop() ?? compiled.pop();
    if (!last) {
        return Xml.appendItemGroup(content, indent => [`${indent}${element}`]);
    }
    return content.slice(0, last.end) + nl + Xml.lineIndent(content, last.start) + element + content.slice(last.end);
}

/** A renamed file or folder: the items of the file (of the files in the folder) name the new path and keep their place */
export function renameFsharpItems(content: string, projectDir: string, oldPath: string, newPath: string): string {
    let result = content;
    for (const item of elements(content, projectDir).filter(element => within(oldPath, element.file)).reverse()) {
        const text = withInclude(result.slice(item.start, item.end), projectDir, path.join(newPath, path.relative(oldPath, item.file)));
        result = result.slice(0, item.start) + text + result.slice(item.end);
    }
    return result;
}

/** A deleted file or folder: its items (the items of the files in it) leave the project file */
export function removeFsharpItems(content: string, projectDir: string, target: string): string {
    let result = content;
    for (const item of elements(content, projectDir).filter(element => within(target, element.file)).reverse()) {
        result = Xml.deleteElement(result, item.start, item.end);
    }
    return result;
}

/**
 * The children of a folder of an F# project in the tree: the compiled files and the folders holding some in compile order (a
 * folder where its first file is, a file with nested files where the first of them is), then the rest as before: folders, then files.
 */
export function orderByCompile<T extends OrderedNode>(nodes: readonly T[], order: readonly string[], parentDir: string): T[] {
    const rankOf = (node: T) => {
        const index = order.findIndex(item => node.isFolder
            ? within(node.path, item) && !sameFile(node.path, item) && within(parentDir, item)
            : [node.path, ...(node.nested ?? [])].some(file => sameFile(file, item)));
        return index < 0 ? undefined : index;
    };
    const ranked = nodes.map(node => ({ node, rank: rankOf(node) }));
    return [
        ...ranked.filter(entry => entry.rank !== undefined).sort((a, b) => a.rank! - b.rank!).map(entry => entry.node),
        ...ranked.filter(entry => entry.rank === undefined && entry.node.isFolder).map(entry => entry.node),
        ...ranked.filter(entry => entry.rank === undefined && !entry.node.isFolder).map(entry => entry.node),
    ];
}

/** The files of the items of a file or folder (of the files in it), in the order of the project file: what a copy or a move to another project takes along */
export function fsharpItemsUnder(content: string, projectDir: string, target: string): string[] {
    return elements(content, projectDir).filter(element => within(target, element.file)).map(element => element.file);
}

/** The text of an item with its Include naming `file` (relative to the project), the rest (metadata) as it was */
function withInclude(text: string, projectDir: string, file: string): string {
    const value = escapeMsbuild(path.relative(projectDir, file).replace(/\//g, '\\'));
    return text.replace(/(\bInclude\s*=\s*)(?:"[^"]*"|'[^']*')/, (_all, prefix: string) => `${prefix}"${Xml.escape(value)}"`);
}

/**
 * Visual Studio's drag (or Cut and Paste) of a file or folder to another folder of the same F# project: its items (a folder's,
 * in their order) name the new path, leave their place and go after the last Compile item of the folder they went to (of the
 * project when that folder has none). Metadata stays. A file the project does not list changes nothing.
 */
export function moveFsharpItems(content: string, projectDir: string, oldPath: string, newPath: string): string {
    const moving = elements(content, projectDir).filter(element => within(oldPath, element.file));
    if (moving.length === 0) {
        return content;
    }
    const texts = moving.map(item => withInclude(content.slice(item.start, item.end), projectDir, path.join(newPath, path.relative(oldPath, item.file))));
    // A replaced file at the new path keeps no item of its own (the moved one takes its place)
    const leaving = elements(content, projectDir).filter(element => within(oldPath, element.file) || within(newPath, element.file));
    let result = content;
    for (const item of leaving.reverse()) {
        result = Xml.deleteElement(result, item.start, item.end);
    }
    const nl = result.includes('\r\n') ? '\r\n' : '\n';
    const compiled = elements(result, projectDir, 'Compile');
    const last = compiled.filter(item => within(path.dirname(newPath), item.shown)).pop() ?? compiled.pop();
    if (!last) {
        return Xml.appendItemGroup(result, indent => texts.map(text => `${indent}${text}`));
    }
    const indent = Xml.lineIndent(result, last.start);
    return result.slice(0, last.end) + texts.map(text => nl + indent + text).join('') + result.slice(last.end);
}
