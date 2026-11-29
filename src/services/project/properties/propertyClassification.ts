// Adapted from jomblebee/csharp-solution-explorer (MIT, Copyright (c) 2026 jomblebee): src/solutionExplorer/projectProperties/propertyClassification.ts
// Decides, per property, where its value comes from and whether the panel may write it into *this*
// project file.
//
// The whole point of the feature hinges on this: a repository that sets `Nullable` or `NoWarn` in a
// shared `Directory.Build.props` must not have that quietly overridden per project because a panel
// rendered an editable text box. So editability follows one rule:
//
//   A *declared* property is editable without asking MSBuild — we can see it in this file.
//   An *undeclared* one is not, until its provenance is known.
//
// Undeclared fields therefore start locked, with a reason, and unlock once the evidence arrives (a
// `Directory.Build.props` read from disk, or an MSBuild evaluation). Inherited values are never
// silently writable — they offer an explicit "override in this project" instead, which is what Visual
// Studio does and what keeps the panel from being a dead end.
//
// Pure — no vscode, no fs, no process, no Node modules: the webview imports its types.
// Notes are English keys with {0} placeholders; `noteArgs` fills them (translated where shown).

import type { Declaration } from '../../../parsers/projectPropertyScanner';
import type { PropertyDefinition } from './propertyCatalog';
import type { Origins } from './propertyOrigins';
import type { PropertyOrigin, PropertyStatus } from '../../../types/propertyStatus';

export type { PropertyOrigin, PropertyStatus };

export interface ClassifyArgs {
  definition: PropertyDefinition;
  /** What this project file declares. */
  declaration: Declaration;
  /** Where MSBuild's import chains define it (before and after the project file). */
  origins?: Origins;
  /** MSBuild's evaluated value. `undefined` means it has not answered (yet, or at all). */
  evaluated?: string;
  /** The SDK's default for this property, from `sdkDefaultFor`. */
  sdkDefault?: string;
}

export function classifyProperty(args: ClassifyArgs): PropertyStatus {
  const { definition, declaration, evaluated } = args;
  const base = { tag: definition.tag, evaluated };

  if (args.origins?.later) {
    const { file, line, value } = args.origins.later;
    return {
      ...base,
      origin: "overridden",
      value: evaluated ?? value,
      editable: false,
      canOverride: false,
      overriddenBy: { file, line },
      note: "Set after the project file by {0}; a value here would have no effect.",
      noteArgs: [fileName(file)],
    };
  }

  switch (declaration.state) {
    case "declared":
      return {
        ...base,
        origin: "declared",
        // The declared text, not the evaluated one: editing must round-trip `$(NoWarn);NU1903` rather
        // than replace it with whatever it expanded to.
        value: declaration.value,
        editable: true,
        declaredLine: declaration.line,
        duplicateLines: declaration.duplicateLines,
        note:
          declaration.duplicateLines && declaration.duplicateLines.length > 1
            ? "Declared {0} times in this project — the last one wins."
            : undefined,
        noteArgs:
          declaration.duplicateLines && declaration.duplicateLines.length > 1
            ? [String(declaration.duplicateLines.length)]
            : undefined,
        canOverride: false,
      };

    case "conditioned":
      return {
        ...base,
        origin: "conditioned",
        value: evaluated ?? "",
        editable: false,
        conditions: declaration.conditions,
        declaredLine: declaration.lines[0],
        note: "Declared under a condition. Edit the project file directly.",
        canOverride: false,
      };

    case "unwritable":
      return {
        ...base,
        origin: "conditioned",
        value: evaluated ?? "",
        editable: false,
        declaredLine: declaration.line,
        note: unwritableNote(declaration.reason),
        canOverride: false,
      };

    case "none":
      return classifyUndeclared(args, base);
  }
}

function classifyUndeclared(
  args: ClassifyArgs,
  base: { tag: string; evaluated?: string },
): PropertyStatus {
  const { evaluated, sdkDefault } = args;

  const imported = args.origins?.imported;
  // A conditional definition is only evidence when its condition may have applied: MSBuild has not answered,
  // or it ended up with that value
  const applies = imported && (!imported.conditional || evaluated === undefined || evaluated === imported.value);
  if (imported && applies) {
    return {
      ...base,
      origin: "inherited",
      value: evaluated ?? imported.value,
      editable: false,
      inheritedFrom: { file: imported.file, line: imported.line },
      note: "Inherited from {0}.",
      noteArgs: [fileName(imported.file)],
      canOverride: true,
    };
  }

  if (evaluated === undefined) {
    // Fail closed. Writing a property whose provenance is unknown is exactly how a shared build
    // configuration gets silently overridden.
    return {
      ...base,
      origin: "unknown",
      value: "",
      editable: false,
      note: "Not verified — MSBuild has not reported this project's evaluated properties.",
      canOverride: true,
    };
  }

  // "Inherited" needs positive evidence, and a non-empty evaluation is not it. The SDK computes plenty
  // of values on its own — LangVersion from the target framework, AssemblyName and RootNamespace and
  // PackageId from the project's file name — and treating those as imported would lock fields that are
  // perfectly safe to edit. So the claim is only made when the value contradicts a default we know
  // (see the imported branch above for the case where we can name the file).
  const effective = evaluated.trim();
  if (effective !== "" && sdkDefault !== undefined && !equalsIgnoreCase(effective, sdkDefault)) {
    return {
      ...base,
      origin: "inherited",
      value: effective,
      editable: false,
      note: "Set by an imported file rather than by this project.",
      canOverride: true,
    };
  }

  return {
    ...base,
    origin: "default",
    value: effective,
    editable: true,
    note: effective !== "" ? "Not set here — the SDK resolves it to `{0}`." : "Not set.",
    noteArgs: effective !== "" ? [effective] : undefined,
    canOverride: false,
  };
}

function unwritableNote(reason: "multiLine" | "cdata" | "unexpectedLocation"): string {
  switch (reason) {
    case "multiLine":
      return "The value spans several lines. Edit the project file directly.";
    case "cdata":
      return "The value is wrapped in CDATA. Edit the project file directly.";
    case "unexpectedLocation":
      return "The property sits outside a <PropertyGroup>. Edit the project file directly.";
  }
}

function fileName(fsPath: string): string {
  return fsPath.split(/[\\/]/).pop() ?? fsPath;
}

function equalsIgnoreCase(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
