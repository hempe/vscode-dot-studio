import { MessageSchema, is } from './messageSchema';

/** A severity as the .editorconfig writes it */
export type EditorConfigSeverity = 'none' | 'silent' | 'suggestion' | 'warning' | 'error';

/** A row of the Whitespace or Code Style tab, its texts in VS Code's language */
export interface EditorConfigSettingRow {
    /** The key, with `#<flag>` for one item of a list option (csharp_new_line_before_open_brace#types) */
    id: string;
    key: string;
    group: string;
    description: string;
    /** checkbox: Whitespace's yes/no options; list: a drop-down of `options` */
    control: 'checkbox' | 'list';
    options: Array<{ value: string; label: string }>;
    /** The value in effect ('true'/'false' for a checkbox) */
    value: string;
    /** Code Style only: the severity in effect */
    severity?: EditorConfigSeverity;
    /** The .editorconfig the value comes from ('' when it is the default) */
    location: string;
    docs?: string;
}

/** A row of the Naming Style tab: a naming rule */
export interface EditorConfigNamingRow {
    /** The rule's name in the file (dotnet_naming_rule.<rule>) */
    rule: string;
    /** The symbols it is for (dotnet_naming_symbols.<symbols>), the name shown in the Type column */
    symbols: string;
    /** The naming style (dotnet_naming_style.<style>) */
    style: string;
    severity: EditorConfigSeverity;
    location: string;
}

/** A row of the Analyzers tab: a rule of the .NET SDK's analyzers */
export interface EditorConfigAnalyzerRow {
    id: string;
    title: string;
    category: string;
    /** undefined: not set, the rule's own default */
    severity?: EditorConfigSeverity;
    location: string;
}

/** What the designer shows */
export interface EditorConfigState {
    /** The opened file's name, relative to the workspace */
    file: string;
    whitespace: EditorConfigSettingRow[];
    codeStyle: EditorConfigSettingRow[];
    naming: EditorConfigNamingRow[];
    /** The naming styles a rule can use */
    namingStyles: string[];
    analyzers: EditorConfigAnalyzerRow[];
    /** The SDK's rules are still being read (`dotnet` runs): the other tabs show at once */
    analyzersLoading?: boolean;
    /** Why the Analyzers tab is empty (no .NET SDK found), or which SDK's rules it shows when not the one global.json asks for */
    analyzersNote?: string;
}

/** Webview -> extension */
export type EditorConfigRequest =
    | { type: 'ready' }
    | { type: 'setValue'; id: string; value: string }
    | { type: 'setSeverity'; id: string; severity: EditorConfigSeverity }
    | { type: 'setNamingStyle'; rule: string; style: string }
    | { type: 'setNamingSeverity'; rule: string; severity: EditorConfigSeverity }
    /** `default`: the rule's own severity (its entry taken out) */
    | { type: 'setAnalyzerSeverity'; id: string; severity: EditorConfigSeverity | 'default' }
    | { type: 'openText' };

/** Extension -> webview */
export type EditorConfigMessage =
    | { type: 'state'; state: EditorConfigState }
    | { type: 'refused'; message: string };

const severity = is.literal<EditorConfigSeverity>('none', 'silent', 'suggestion', 'warning', 'error');

/** The designer's requests as `EditorConfigEditorProvider` checks them where they arrive (see messageSchema.ts) */
export const editorConfigRequests: MessageSchema<EditorConfigRequest> = {
    ready: {},
    setValue: { id: is.string, value: is.string },
    setSeverity: { id: is.string, severity },
    setNamingStyle: { rule: is.string, style: is.string },
    setNamingSeverity: { rule: is.string, severity },
    setAnalyzerSeverity: { id: is.string, severity: is.literal<EditorConfigSeverity | 'default'>('none', 'silent', 'suggestion', 'warning', 'error', 'default') },
    openText: {},
};
