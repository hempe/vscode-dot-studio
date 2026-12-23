import * as crypto from 'crypto';
import * as path from 'path';
import { ISolutionEditor, NewProjectEntry } from './ISolutionEditor';
import { childGuidsOf, folderPathOf } from './solutionFolders';
import { SolutionFile, SolutionProject, PROJECT_TYPE_GUIDS } from '../types/solution';
import { SolutionFileParser } from '../parsers/solutionFileParser';
import { SolutionFileEditor } from '../parsers/solutionFileEditor';
import { renameProjectInSln } from '../parsers/projectRename';
import { slnProjectTypeGuid } from '../parsers/projectKind';
import { t } from '../core/i18n';

const sameGuid = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Line ending used by the file, so line-based edits don't mix CRLF and LF */
const eolOf = (content: string) => content.includes('\r\n') ? '\r\n' : '\n';

/** Applies a line edit to the text, written back with the file's line endings */
const editLines = (content: string, edit: (lines: string[]) => string[]) => edit(content.split(/\r?\n/)).join(eolOf(content));

/**
 * The edits of a .sln: Visual Studio's text format, a `Project` block per project and solution folder, the hierarchy in the
 * NestedProjects section. Composed of SolutionFileEditor's line edits.
 */
export const slnEditor: ISolutionEditor = {
    addFolder(content: string, _file: SolutionFile, name: string, parentGuid?: string): string {
        return editLines(content, lines => {
            const folderGuid = `{${crypto.randomUUID().toUpperCase()}}`;
            // After the other projects, before the Global section (or at the end when there is none)
            let insertIndex = lines.findIndex(line => line.trim().startsWith('Global'));
            if (insertIndex === -1) {
                insertIndex = lines.length;
            }
            const newLines = [
                ...lines.slice(0, insertIndex),
                `Project("${PROJECT_TYPE_GUIDS.SOLUTION_FOLDER}") = "${name}", "${name}", "${folderGuid}"`,
                'EndProject',
                ...lines.slice(insertIndex),
            ];
            return parentGuid ? SolutionFileEditor.addNestedProjectEntry(newLines, folderGuid, parentGuid) : newLines;
        });
    },

    removeFolder(content: string, file: SolutionFile, folderGuid: string): string {
        const folder = folderOf(file, folderGuid);
        return editLines(content, lines => {
            const children = childGuidsOf(file, folderGuid);
            // Every project and folder in it, of any project type (a SQL project is not a .NET one)
            let newLines = lines;
            for (const childGuid of children) {
                const child = file.projects.find(p => sameGuid(p.guid, childGuid));
                if (!child) {
                    continue;
                }
                if (SolutionFileParser.isSolutionFolder(child)) {
                    newLines = SolutionFileEditor.removeSolutionFolderProject(newLines, child.name, childGuid);
                } else {
                    newLines = SolutionFileEditor.removeProjectByGuid(newLines, childGuid);
                    newLines = SolutionFileEditor.removeProjectConfigurationLines(newLines, childGuid);
                }
            }
            newLines = SolutionFileEditor.removeSolutionFolderProject(newLines, folder.name, folderGuid);
            // The NestedProjects lines of the folder and of everything that was in it
            newLines = SolutionFileEditor.removeNestedProjectEntries(newLines, folderGuid);
            for (const childGuid of children) {
                newLines = SolutionFileEditor.removeNestedProjectEntries(newLines, childGuid);
            }
            return newLines;
        });
    },

    renameFolder(content: string, file: SolutionFile, folderGuid: string, newName: string): string {
        const oldName = folderOf(file, folderGuid).name;
        // Project("{solution folder type}") = "OldName", "OldName", "{folder-guid}"
        return editLines(content, lines => lines.map(line => {
            const trimmed = line.trim();
            return trimmed.includes(`Project("${PROJECT_TYPE_GUIDS.SOLUTION_FOLDER}")`) && trimmed.includes(`"${oldName}"`) && trimmed.includes(folderGuid)
                ? line.split(`"${oldName}"`).join(`"${newName}"`)
                : line;
        }));
    },

    moveFolder(content: string, _file: SolutionFile, folderGuid: string, targetGuid: string | undefined): string {
        return editLines(content, lines => SolutionFileEditor.setNestedParent(lines, folderGuid, targetGuid));
    },

    addItem(content: string, _file: SolutionFile, folderGuid: string, relativePath: string): string {
        return editLines(content, lines => SolutionFileEditor.addSolutionItemToFolder(lines, folderGuid, relativePath));
    },

    removeItem(content: string, relativePath: string): string {
        return editLines(content, lines => SolutionFileEditor.removeSolutionItemFromFile(lines, relativePath));
    },

    moveItem(content: string, _file: SolutionFile, fromGuid: string, toGuid: string, relativePath: string): string {
        return editLines(content, lines => SolutionFileEditor.moveSolutionItemLines(lines, fromGuid, toGuid, relativePath));
    },

    addProject(content: string, file: SolutionFile, entry: NewProjectEntry): string {
        const segments = entry.folderPath ? entry.folderPath.split(/[\\/]/).filter(Boolean) : [];
        const parentGuid = entry.folderPath
            ? file.projects.find(p => SolutionFileParser.isSolutionFolder(p) && folderPathOf(file, p.guid) === segments.join('/'))?.guid
            : undefined;
        if (entry.folderPath && !parentGuid) {
            throw new Error(t('Solution folder \'{0}\' not found.', entry.folderPath));
        }
        const name = path.basename(entry.projectPath, path.extname(entry.projectPath));
        return editLines(content, lines => SolutionFileEditor.addProjectEntry(lines, {
            typeGuid: slnProjectTypeGuid(entry.projectPath),
            name,
            relativePath: entry.relativePath,
            guid: entry.guid,
        }, parentGuid));
    },

    removeProject(content: string, project: SolutionProject): string {
        return editLines(content, lines => SolutionFileEditor.removeProject(lines, project.guid));
    },

    moveProject(content: string, _file: SolutionFile, project: SolutionProject, targetGuid: string | undefined): string {
        return editLines(content, lines => SolutionFileEditor.setNestedParent(lines, project.guid, targetGuid));
    },

    renameProject(content: string, oldRelativePath: string, newRelativePath: string, newName: string): string {
        return renameProjectInSln(content, oldRelativePath, newRelativePath, newName);
    },
};

/** The solution folder of that GUID; throws when it is not there */
function folderOf(file: SolutionFile, folderGuid: string): SolutionProject {
    const folder = file.projects.find(p => p.guid === folderGuid && SolutionFileParser.isSolutionFolder(p));
    if (!folder) {
        throw new Error(`Solution folder "${folderGuid}" not found`);
    }
    return folder;
}
