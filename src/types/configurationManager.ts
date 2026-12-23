export interface ConfigurationManagerProject {
    path: string;
    name: string;
    /** Configurations and platforms the project file declares (<Configurations>, <Platforms>), for the dropdowns */
    configurations: string[];
    platforms: string[];
}

export interface ConfigurationManagerState {
    configurations: string[];
    platforms: string[];
    activeConfiguration: string;
    activePlatform: string;
    projects: ConfigurationManagerProject[];
    /** "projectPath|configuration|platform" -> mapping; explicit mappings only, the UI resolves defaults */
    mappings: Record<string, { configuration: string; platform: string; build: boolean }>;
}

export type ConfigurationManagerRequest =
    | { type: 'ready' }
    | { type: 'setActive'; configuration: string; platform: string }
    | { type: 'setMapping'; project: string; configuration: string; platform: string; mapping: { configuration: string; platform: string; build: boolean } }
    /** `createProjectConfigurations`: Visual Studio's "Create new project configurations" */
    | { type: 'addConfiguration'; name: string; copyFrom?: string; createProjectConfigurations?: boolean }
    | { type: 'renameConfiguration'; from: string; to: string }
    | { type: 'removeConfiguration'; name: string }
    /** `createProjectPlatforms`: Visual Studio's "Create new project platforms" */
    | { type: 'addPlatform'; name: string; copyFrom?: string; createProjectPlatforms?: boolean }
    | { type: 'renamePlatform'; from: string; to: string }
    | { type: 'removePlatform'; name: string }
    // A project's own configurations and platforms (the grid's <New...> and <Edit...>): written to its project file.
    // `configuration`/`platform`: the solution pair the grid shows, which picks the new one when no solution entry is created.
    | { type: 'addProjectConfiguration'; project: string; name: string; copyFrom?: string; createSolutionConfigurations: boolean; configuration: string; platform: string }
    | { type: 'addProjectPlatform'; project: string; name: string; copyFrom?: string; createSolutionPlatforms: boolean; configuration: string; platform: string }
    | { type: 'renameProjectConfiguration'; project: string; from: string; to: string }
    | { type: 'renameProjectPlatform'; project: string; from: string; to: string }
    | { type: 'removeProjectConfiguration'; project: string; name: string }
    | { type: 'removeProjectPlatform'; project: string; name: string };

export type ConfigurationManagerMessage =
    | { type: 'state'; state: ConfigurationManagerState }
    | { type: 'error'; message: string };
