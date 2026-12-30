import { SolutionFile } from '../types/solution';
import { SolutionFileParser } from '../parsers/solutionFileParser';

// The hierarchy of a parsed solution's folders, for both formats (a .slnx folder has a GUID derived from its path)

const sameGuid = (a: string | undefined, b: string) => a?.toUpperCase() === b.toUpperCase();

/** The names from the root down to the solution folder (`['src', 'libs']`); throws when a folder of the chain is not there */
export function folderSegmentsOf(file: SolutionFile, folderGuid: string): string[] {
    const segments: string[] = [];
    let guid: string | undefined = folderGuid;
    while (guid) {
        const current: string = guid;
        const folder = file.projects.find(p => p.guid === current && SolutionFileParser.isSolutionFolder(p));
        if (!folder) {
            throw new Error(`Solution folder "${current}" not found`);
        }
        segments.unshift(folder.name);
        guid = file.nestedProjects.find(n => n.childGuid === current)?.parentGuid;
    }
    return segments;
}

/** The path of a solution folder as `dotnet sln add --solution-folder` takes it (`Libs/Inner`), undefined when it is not there */
export function folderPathOf(file: SolutionFile, folderGuid: string): string | undefined {
    const names: string[] = [];
    const seen = new Set<string>();
    let guid: string | undefined = folderGuid;
    while (guid && !seen.has(guid.toUpperCase())) {
        seen.add(guid.toUpperCase());
        const current: string = guid;
        const folder = file.projects.find(p => sameGuid(p.guid, current));
        if (!folder) {
            return undefined;
        }
        names.unshift(folder.name);
        guid = file.nestedProjects.find(n => sameGuid(n.childGuid, current))?.parentGuid;
    }
    return names.join('/');
}

/** The GUIDs of everything in the solution folder: its projects and folders, and what is in those, depth first */
export function childGuidsOf(file: SolutionFile, parentGuid: string): string[] {
    const hierarchy = SolutionFileParser.buildProjectHierarchy(file);
    const collect = (guid: string): string[] => (hierarchy.get(guid) ?? []).flatMap(child =>
        SolutionFileParser.isSolutionFolder(child) ? [child.guid, ...collect(child.guid)] : [child.guid]);
    return collect(parentGuid);
}
