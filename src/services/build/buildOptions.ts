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
