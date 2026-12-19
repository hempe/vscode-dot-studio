import type { ToolScope } from '../../types/dotnetTools';

/** How a tool's command is typed: a local tool's with `dotnet` before it; a `dotnet-x` command as `dotnet x` (no Node: the tools tab uses it) */
export function toolCommandLine(scope: ToolScope, command: string): string {
    if (/^dotnet-/i.test(command)) {
        return `dotnet ${command.slice('dotnet-'.length)}`;
    }
    return scope === 'local' ? `dotnet ${command}` : command;
}
