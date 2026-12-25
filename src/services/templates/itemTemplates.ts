import * as path from 'path';

export type BuiltinItemKind = 'class' | 'interface' | 'record' | 'enum' | 'struct';

/** The basic C# types, written directly: faster than `dotnet new class`, which also misses the folder namespace */
export const BUILTIN_ITEMS: readonly { readonly kind: BuiltinItemKind; readonly label: string; readonly defaultName: string }[] = [
    { kind: 'class', label: 'Class', defaultName: 'Class1.cs' },
    { kind: 'interface', label: 'Interface', defaultName: 'Interface1.cs' },
    { kind: 'record', label: 'Record', defaultName: 'Record1.cs' },
    { kind: 'enum', label: 'Enum', defaultName: 'Enum1.cs' },
    { kind: 'struct', label: 'Struct', defaultName: 'Struct1.cs' },
];

export function builtinItemContent(kind: BuiltinItemKind, name: string, namespace: string, eol = '\n'): string {
    return [`namespace ${namespace};`, '', `public ${kind} ${name}`, '{', '}', ''].join(eol);
}

export type FsharpItemKind = 'fsSource' | 'fsSignature' | 'fsScript';

/**
 * Visual Studio's F# items, written directly: the SDK has no F# item templates. The project file gets their item (F# has no
 * default items), where Add New Item or Add Above / Add Below put it in the compile order.
 */
export const FSHARP_ITEMS: readonly { readonly kind: FsharpItemKind; readonly label: string; readonly defaultName: string; readonly extension: string }[] = [
    { kind: 'fsSource', label: 'Source File', defaultName: 'File1.fs', extension: '.fs' },
    { kind: 'fsSignature', label: 'Signature File', defaultName: 'File1.fsi', extension: '.fsi' },
    { kind: 'fsScript', label: 'Script File', defaultName: 'Script1.fsx', extension: '.fsx' },
];

/** A source or signature file is a module named after the file (double backticks when the name is not an identifier); a script starts empty */
export function fsharpItemContent(kind: FsharpItemKind, name: string, eol = '\n'): string {
    if (kind === 'fsScript') {
        return '';
    }
    const moduleName = /^[A-Za-z_][A-Za-z0-9_']*$/.test(name) ? name : `\`\`${name}\`\``;
    return [`module ${moduleName}`, ''].join(eol);
}

export type VbItemKind = 'vbClass' | 'vbInterface' | 'vbModule' | 'vbCodeFile';

/**
 * Visual Studio's Visual Basic items, written directly: the SDK has no Visual Basic item templates but the test ones (#195). No
 * Structure or Enum: Visual Basic refuses an empty one (BC30281, BC30280), and Visual Studio has no such item either.
 */
export const VB_ITEMS: readonly { readonly kind: VbItemKind; readonly label: string; readonly defaultName: string; readonly extension: '.vb' }[] = [
    { kind: 'vbClass', label: 'Class', defaultName: 'Class1.vb', extension: '.vb' },
    { kind: 'vbInterface', label: 'Interface', defaultName: 'Interface1.vb', extension: '.vb' },
    { kind: 'vbModule', label: 'Module', defaultName: 'Module1.vb', extension: '.vb' },
    { kind: 'vbCodeFile', label: 'Code File', defaultName: 'CodeFile1.vb', extension: '.vb' },
];

/** As Visual Studio writes them: no namespace (the project's root namespace applies), an empty body; a code file is empty */
export function vbItemContent(kind: VbItemKind, name: string, eol = '\n'): string {
    switch (kind) {
        case 'vbClass': return [`Public Class ${name}`, '', 'End Class', ''].join(eol);
        case 'vbInterface': return [`Public Interface ${name}`, '', 'End Interface', ''].join(eol);
        case 'vbModule': return [`Module ${name}`, '', 'End Module', ''].join(eol);
        case 'vbCodeFile': return '';
    }
}

/** The name `dotnet new -n` expects: without a typed extension */
export function itemBaseName(name: string): string {
    return name.replace(/\.[A-Za-z]+$/, '');
}

/** Sets the first namespace declaration, file-scoped or block, to `namespace` */
export function replaceNamespace(content: string, namespace: string): string {
    return content.replace(/^(\s*namespace\s+)[A-Za-z_][\w.]*/m, `$1${namespace}`);
}

/** A folder name as a namespace segment: invalid characters become `_`, a leading digit gets one */
export function namespaceSegment(folderName: string): string {
    const segment = folderName.replace(/[^A-Za-z0-9_]/g, '_');
    return /^[0-9]/.test(segment) ? `_${segment}` : segment;
}

export function projectLanguage(projectPath: string): 'C#' | 'F#' | 'VB' {
    switch (path.extname(projectPath).toLowerCase()) {
        case '.fsproj': return 'F#';
        case '.vbproj': return 'VB';
        default: return 'C#';
    }
}
