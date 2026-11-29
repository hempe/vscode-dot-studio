// How a project property is shown on the Project Properties pages: shared by the extension host
// (services/project/properties/propertyClassification.ts) and the webview. Types only, no runtime imports.

export type PropertyOrigin =
  /** Declared unconditionally in this project file. */
  | "declared"
  /** Declared, but under a condition this writer will not touch. */
  | "conditioned"
  /** Comes from a Directory.Build.props or an import. */
  | "inherited"
  /** Not set anywhere; the SDK's default applies. */
  | "default"
  /** Set after the project file (Directory.Build.targets or what it imports); the project's own value has no effect. */
  | "overridden"
  /** Not declared here, and nothing has told us where it comes from yet. */
  | "unknown";

export interface PropertyStatus {
  tag: string;
  origin: PropertyOrigin;
  /** What the editor field shows: the declared text, or the effective value for read-only origins. */
  value: string;
  /** Whether the panel may write this tag into this project file right now. */
  editable: boolean;
  /** Why it is not editable, or where the value comes from. Shown next to the field. */
  note?: string;
  /** Fills the `{0}` placeholders of `note`. */
  noteArgs?: string[];
  /** For `conditioned`: the conditions in the way, verbatim. */
  conditions?: string[];
  declaredLine?: number;
  inheritedFrom?: { file: string; line?: number };
  /** For `overridden`: the file that sets it after the project file. */
  overriddenBy?: { file: string; line: number };
  /** MSBuild's expansion, shown as a hint when the declared text contains `$(…)`. */
  evaluated?: string;
  /** Several unconditional declarations exist; the last one is the effective one. */
  duplicateLines?: number[];
  /** Offering "override in this project" makes sense for inherited and default values. */
  canOverride: boolean;
}
