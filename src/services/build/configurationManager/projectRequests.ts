import { ConfigurationManagerRequest } from '../../../types/configurationManager';
import {
    addProjectName, canEditNames, ConfigurationPart, declaredNames, displayName, removeProjectName, renameProjectName, sameName, validProjectName,
} from '../../../parsers/projectConfigurationEdits';
import { addConfiguration, addPlatform, ConfigurationModel, ProjectMapping, resolveMapping, setMapping } from './model';
import { applyRequest } from './requests';

/** The new solution model and the project files to write (by the project's solution path), none when only the solution changes */
export interface ConfigurationEdit {
    model: ConfigurationModel;
    projectTexts: Record<string, string>;
}

const listOf = (model: ConfigurationModel, part: ConfigurationPart) => part === 'configuration' ? model.configurations : model.platforms;
const declared = (text: string, part: ConfigurationPart) => part === 'configuration' ? declaredNames(text).configurations : declaredNames(text).platforms;

/** Every solution pair the model has, `[configuration, platform]` */
function pairs(model: ConfigurationModel): Array<[string, string]> {
    return model.configurations.flatMap(configuration => model.platforms.map((platform): [string, string] => [configuration, platform]));
}

/** The solution pairs with `name` on the `part` side */
function pairsOf(model: ConfigurationModel, part: ConfigurationPart, name: string): Array<[string, string]> {
    return pairs(model).filter(([configuration, platform]) => (part === 'configuration' ? configuration : platform) === name);
}

/** The project builds in `value` (its own configuration or platform) for the solution pair */
function mapTo(model: ConfigurationModel, project: string, [configuration, platform]: [string, string], part: ConfigurationPart, value: string): ConfigurationModel {
    const current = resolveMapping(model, project, configuration, platform);
    const mapping: ProjectMapping = { ...current, [part]: value };
    return setMapping(model, project, configuration, platform, mapping);
}

function addSolutionEntry(model: ConfigurationModel, part: ConfigurationPart, name: string, copyFrom: string | undefined, projects: readonly string[]): ConfigurationModel {
    return part === 'configuration' ? addConfiguration(model, name, copyFrom, projects) : addPlatform(model, name, copyFrom, projects);
}

/** A project's <New...>: its project file gets the name; the solution gets one of that name too when `createSolution` */
function addToProject(model: ConfigurationModel, part: ConfigurationPart, request: { project: string; name: string; copyFrom?: string; configuration: string; platform: string },
    createSolution: boolean, projects: readonly string[], files: Record<string, string>): ConfigurationEdit {
    const text = addProjectName(files[request.project] ?? '', part, request.name, request.copyFrom);
    const name = displayName(part, request.name);
    const shown: [string, string] = [request.configuration, request.platform];
    if (!createSolution) {
        return { model: mapTo(model, request.project, shown, part, name), projectTexts: { [request.project]: text } };
    }
    const solutionNames = listOf(model, part);
    let solutionName = solutionNames.find(existing => sameName(part, existing, name));
    if (!solutionName) {
        // The other projects start as in the solution entry of the copied one's name, else as in the one shown
        const shownName = part === 'configuration' ? request.configuration : request.platform;
        const copy = solutionNames.find(existing => request.copyFrom !== undefined && sameName(part, existing, request.copyFrom)) ?? shownName;
        model = addSolutionEntry(model, part, name, copy, projects);
        solutionName = name;
    }
    for (const pair of pairsOf(model, part, solutionName)) {
        model = mapTo(model, request.project, pair, part, name);
    }
    return { model, projectTexts: { [request.project]: text } };
}

/**
 * The solution's Add with "Create new project configurations/platforms": each project that has one of the copied name gets the new
 * one (a copy of it), each that has the new one already is mapped to it; the others build as in the copied solution entry.
 * Without a source every project gets it. A project whose list is set under a condition (or over several lines) builds as copied
 * too: Visual Studio also creates the project entries only where the project can take them; the name is checked once for all.
 */
function addToSolution(model: ConfigurationModel, part: ConfigurationPart, request: { name: string; copyFrom?: string }, projects: readonly string[],
    files: Record<string, string>): ConfigurationEdit {
    if (projects.some(project => files[project])) {
        validProjectName(request.name);
    }
    const added = addSolutionEntry(model, part, request.name, request.copyFrom, projects);
    const name = listOf(added, part)[listOf(added, part).length - 1];
    let result = added;
    const projectTexts: Record<string, string> = {};
    for (const project of projects) {
        const text = files[project];
        if (!text || !canEditNames(text, part)) {
            continue;
        }
        const names = declared(text, part);
        if (!names.some(existing => sameName(part, existing, name))) {
            const copyFrom = request.copyFrom;
            if (copyFrom !== undefined && !names.some(existing => sameName(part, existing, copyFrom))) {
                continue;
            }
            projectTexts[project] = addProjectName(text, part, name, copyFrom);
        }
        for (const pair of pairsOf(result, part, name)) {
            result = mapTo(result, project, pair, part, displayName(part, name));
        }
    }
    return { model: result, projectTexts };
}

/** A project's <Edit...> Rename: its project file, and every solution pair that builds it in the old name */
function renameInProject(model: ConfigurationModel, part: ConfigurationPart, request: { project: string; from: string; to: string }, files: Record<string, string>): ConfigurationEdit {
    const text = renameProjectName(files[request.project] ?? '', part, request.from, request.to);
    const to = displayName(part, request.to);
    for (const pair of pairs(model)) {
        if (sameName(part, resolveMapping(model, request.project, ...pair)[part], request.from)) {
            model = mapTo(model, request.project, pair, part, to);
        }
    }
    return { model, projectTexts: { [request.project]: text } };
}

/** A project's <Edit...> Remove: pairs that built it in the removed one build it in the remaining one of the solution's name, else the first */
function removeFromProject(model: ConfigurationModel, part: ConfigurationPart, request: { project: string; name: string }, files: Record<string, string>): ConfigurationEdit {
    const text = removeProjectName(files[request.project] ?? '', part, request.name);
    const remaining = declared(text, part);
    for (const pair of pairs(model)) {
        if (sameName(part, resolveMapping(model, request.project, ...pair)[part], request.name)) {
            const solutionName = part === 'configuration' ? pair[0] : pair[1];
            model = mapTo(model, request.project, pair, part, remaining.find(existing => sameName(part, existing, solutionName)) ?? remaining[0]);
        }
    }
    return { model, projectTexts: { [request.project]: text } };
}

/**
 * Applies a request to the solution model and, for the project-level ones, to the project files (`files`: their text by the
 * project's solution path). Throws a user-readable Error, before anything is written, for invalid input.
 */
export function applyConfigurationRequest(model: ConfigurationModel, request: ConfigurationManagerRequest, projects: readonly string[],
    files: Record<string, string>): ConfigurationEdit {
    switch (request.type) {
        case 'addConfiguration':
            return request.createProjectConfigurations ? addToSolution(model, 'configuration', request, projects, files) : { model: applyRequest(model, request, projects), projectTexts: {} };
        case 'addPlatform':
            return request.createProjectPlatforms ? addToSolution(model, 'platform', request, projects, files) : { model: applyRequest(model, request, projects), projectTexts: {} };
        case 'addProjectConfiguration': return addToProject(model, 'configuration', request, request.createSolutionConfigurations, projects, files);
        case 'addProjectPlatform': return addToProject(model, 'platform', request, request.createSolutionPlatforms, projects, files);
        case 'renameProjectConfiguration': return renameInProject(model, 'configuration', request, files);
        case 'renameProjectPlatform': return renameInProject(model, 'platform', request, files);
        case 'removeProjectConfiguration': return removeFromProject(model, 'configuration', request, files);
        case 'removeProjectPlatform': return removeFromProject(model, 'platform', request, files);
        default: return { model: applyRequest(model, request, projects), projectTexts: {} };
    }
}
