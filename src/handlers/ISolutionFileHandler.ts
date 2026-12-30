import { SolutionFile } from '../types/solution';
import { ISolutionEditor } from './ISolutionEditor';

/**
 * Interface for handling solution file operations (.sln or .slnx)
 */
export interface ISolutionFileHandler {
    /**
     * The absolute path to the solution file
     */
    readonly filePath: string;

    /**
     * The type of solution file
     */
    readonly fileType: '.sln' | '.slnx';

    /**
     * Reads the raw content of the solution file
     */
    read(): Promise<string>;

    /**
     * Writes raw content to the solution file
     */
    write(content: string): Promise<void>;

    /**
     * Parses the raw content into a SolutionFile object
     */
    parse(content: string): Promise<SolutionFile>;

    /** The edits of this format's text: what changes the solution file goes through them */
    readonly editor: ISolutionEditor;

    /**
     * Whether the text lacks what every file of this format starts with (a .sln's header): read while the file is replaced, it is
     * empty or half written. A .slnx has no such line (one cut short does not parse).
     */
    missingHeader(content: string): boolean;
}
