// Launch profile edit types shared by the extension host (parsers/launchSettingsEdit.ts) and the Project
// Properties webview. Types only, no runtime imports: the webview can import this file safely.

/** The subset of profile fields the editor owns and writes; mirrors `LaunchProfile` minus `name`. */
export interface EditableProfileFields {
    commandName: string;
    executablePath?: string;
    commandLineArgs?: string;
    workingDirectory?: string;
    applicationUrl?: string;
    launchUrl?: string;
    launchBrowser: boolean;
    dotnetRunMessages: boolean;
    environmentVariables: Record<string, string>;
}

export interface LaunchSettingsEdit {
    /** Final profile names, in the order they should appear. */
    order: string[];
    /** Editable fields per final profile name. */
    profiles: Record<string, EditableProfileFields>;
    /** Final name -> original name, so a renamed profile keeps its unknown raw keys. */
    renames?: Record<string, string>;
}
