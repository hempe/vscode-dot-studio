// Endpoints Explorer's Generate Request, as Visual Studio writes it: into `<project>.http` in the project's folder (created when
// missing, starting with `@<project>_HostAddress = <the launch profile's URL>`), `METHOD {{<project>_HostAddress}}/route`, route
// parameters as variables, a JSON body to fill in for POST/PUT/PATCH, `###` after it. No vscode here (unit-tested).
import { parseLaunchSettings } from '../../parsers/launchSettingsRead';

export interface EndpointRoute {
    method: string;
    route: string;
}

/** What `dotnet run` listens on without launch settings */
const DEFAULT_HOST = 'http://localhost:5000';

export const hostVariableName = (projectName: string) => `${projectName.replace(/[^\w.]/g, '_')}_HostAddress`;

/** The first URL of the first `Project` launch profile, as the `.http` file of Visual Studio's templates has it */
export function hostAddressOf(launchSettingsText: string | undefined): string {
    const profile = launchSettingsText ? parseLaunchSettings(launchSettingsText).profiles.find(found => found.commandName === 'Project' && found.applicationUrl) : undefined;
    return profile?.applicationUrl?.split(';')[0].trim() || DEFAULT_HOST;
}

const NUMERIC = /^(int|long|decimal|double|float)$/i;

export function requestText(endpoint: EndpointRoute, hostVariable: string): string {
    const parameters: string[] = [];
    const route = endpoint.route.replace(/\{\*{0,2}([^}:=?]+)(?::([^}=?]+))?[^}]*\}/g, (_whole, name: string, constraint?: string) => {
        if (!parameters.some(parameter => parameter.startsWith(`@${name}=`))) {
            parameters.push(`@${name}=${constraint && NUMERIC.test(constraint.split(':')[0]) ? '0' : 'string'}`);
        }
        return `{{${name}}}`;
    });
    const withBody = ['POST', 'PUT', 'PATCH'].includes(endpoint.method);
    return [
        ...parameters,
        `${endpoint.method} {{${hostVariable}}}${route.startsWith('/') ? route : `/${route}`}`,
        ...(withBody ? ['Content-Type: application/json'] : []),
        'Accept: application/json',
        '',
        ...(withBody ? ['{', '  //Todo', '}', ''] : []),
        '###',
        '',
    ].join('\n');
}

/**
 * The .http file's new text with `request` at its end (`existing` undefined: a new file). The host variable goes to the top when the file
 * does not define it and no environment does (`definedByEnvironment`).
 */
export function addRequest(existing: string | undefined, request: string, hostVariable: string, hostAddress: string, definedByEnvironment: boolean): string {
    const defines = existing !== undefined && new RegExp(`^\\s*@${hostVariable}\\s*=`, 'm').test(existing);
    const header = !defines && !definedByEnvironment ? `@${hostVariable} = ${hostAddress}\n\n` : '';
    const body = existing?.trimEnd() ? `${existing.trimEnd()}\n\n` : '';
    return `${header}${body}${request}`;
}
