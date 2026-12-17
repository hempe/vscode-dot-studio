/** Visual Studio's build options (Tools > Options > Projects and Solutions > Build and Run) */
export interface BuildOptions {
    /** How many projects build at the same time; undefined: MSBuild's default, one per core */
    readonly maxCpuCount: number | undefined;
    /** Whether MSBuild's worker processes stay alive for the next build (faster builds, as Visual Studio does) */
    readonly reuseNodes: boolean;
}

/**
 * The MSBuild arguments of the build options, for `dotnet build`, `clean`, `pack`, `publish` and `msbuild` only: `dotnet test` on
 * .NET 10 refuses `-maxCpuCount` (a lesson of C# Solution Explorer). Nothing when the defaults apply.
 */
export function buildOptionArgs(options: BuildOptions): string[] {
    const count = options.maxCpuCount;
    return [
        ...(count !== undefined && Number.isInteger(count) && count >= 1 ? [`-maxCpuCount:${count}`] : []),
        ...(options.reuseNodes ? [] : ['-nodeReuse:false']),
    ];
}

/**
 * For the `dotnet msbuild` runs the extension starts by itself (evaluations, design-time queries such as the analyzers
 * of a project): no MSBuild worker nodes stay alive afterwards, as Visual Studio's design-time builds leave none. A query
 * that runs targets on project references (ResolveProjectReferences) starts worker nodes, which otherwise idle for
 * 15 minutes. Builds the user starts follow `shinobi.build.reuseNodes` instead.
 */
export const BACKGROUND_MSBUILD_ARGS: readonly string[] = ['-nodeReuse:false'];
