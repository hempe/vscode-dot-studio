import * as vscode from 'vscode';
import { logger } from '../../../core/logger';
import { aspireServiceDebugging } from '../../../features/loaders';
import { appHostOfLaunch } from './ide/serviceLaunch';

const log = logger('AspireServiceDebugging');

/**
 * F5 on an Aspire AppHost (a `coreclr` launch, variables substituted): the AppHost gets an IDE session endpoint, so that the services it
 * starts run in debug sessions of their own (ide/serviceDebugging.ts, loaded here on the first AppHost). Anything else, and Start
 * Without Debugging, is returned unchanged.
 */
export class AspireServiceDebuggingProvider implements vscode.DebugConfigurationProvider {
    async resolveDebugConfigurationWithSubstitutedVariables(folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): Promise<vscode.DebugConfiguration> {
        const appHost = appHostOfLaunch(config);
        if (!appHost) {
            return config;
        }
        try {
            const feature = await aspireServiceDebugging();
            return await feature.prepareAppHost(folder, config, appHost);
        } catch (error) {
            log.error('Aspire service debugging could not be prepared; the services run without the debugger:', error);
            return config;
        }
    }
}
