import type { ResxRow } from '../services/resx/resxDocument';

/** What the resource editor shows */
export interface ResxState {
    /** The neutral file's name (`Strings.resx`) */
    neutral: string;
    /** The file the editor was opened on */
    opened: string;
    /** Culture names of the culture files, in column order */
    cultures: string[];
    rows: ResxRow[];
    /** A file that could not be read (not well-formed XML): its name and why; the table is then empty and nothing is edited */
    error?: string;
    /** Culture files changed through this editor that are not saved yet (they are saved with the opened file) */
    unsaved: string[];
    /** The strongly typed class next to the neutral file (`Strings.Designer.cs`), if there is one */
    designer?: string;
}

/** Webview -> extension. `culture` '' is the neutral file */
export type ResxRequest =
    | { type: 'ready' }
    | { type: 'setValue'; name: string; culture: string; value: string }
    | { type: 'setComment'; name: string; comment: string }
    | { type: 'add'; name: string; value: string; comment: string }
    | { type: 'rename'; name: string; newName: string }
    | { type: 'remove'; name: string }
    | { type: 'addCulture' }
    | { type: 'openXml' };

/** Extension -> webview */
export type ResxMessage =
    | { type: 'state'; state: ResxState }
    | { type: 'refused'; message: string };
