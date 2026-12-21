/**
 * Builds and starts the container of a Docker launch profile (Visual Studio's fast mode, see containerCommands.ts) with the engine
 * commands given to `run`. No vscode here: the caller shows the output and the errors.
 */
import * as fs from 'fs';
import * as path from 'path';
import { ContainerEngine } from './containerEngine';
import { ContainerProfile, readContainerProfile, readProjectContainerSettings } from './containerProfile';
import {
    buildArgs, containerEnvironment, containerName, containerPorts, ContainerPorts, ExportedCertificate, fastModeStage, imageTag, joinArguments,
    portArguments, runArgs,
} from './containerCommands';

/** Why the container could not be started, for the message */
export class ContainerStartError extends Error {
    constructor(readonly reason: 'noProfile' | 'noDockerfile' | 'build' | 'run', readonly detail: string) {
        super(`${reason}: ${detail}`);
        this.name = 'ContainerStartError';
    }
}

export interface ContainerStartOptions {
    readonly engine: ContainerEngine;
    readonly projectPath: string;
    readonly solutionDir: string;
    readonly profileName: string;
    /** netcoredbg's folder: mounted to debug */
    readonly debuggerDir?: string;
    /** The exported development certificate and its folder (with SSL) */
    readonly certificate?: ExportedCertificate & { readonly dir: string };
    readonly userSecretsDir?: string;
}

export interface StartedContainer {
    readonly engine: ContainerEngine;
    readonly name: string;
    readonly profile: ContainerProfile;
    readonly ports: ContainerPorts;
    /** Whether the app has HTTPS (useSSL with a certificate) */
    readonly https: boolean;
}

/** Runs the engine with these arguments; rejects when it fails */
export type RunEngine = (args: string[]) => Promise<void>;

/** The profile of the project's launchSettings.json, undefined when it is no Docker profile (any more) */
export function readProjectContainerProfile(projectPath: string, profileName: string): ContainerProfile | undefined {
    const file = path.join(path.dirname(projectPath), 'Properties', 'launchSettings.json');
    return fs.existsSync(file) ? readContainerProfile(fs.readFileSync(file, 'utf8'), profileName) : undefined;
}

/**
 * Builds the Dockerfile's fast mode stage as `<project>:dev`, removes a container of the project's name left from an earlier start
 * (Visual Studio reuses it; a new one takes changed settings) and starts an idle one with the folders mounted
 */
export async function startContainer(options: ContainerStartOptions, run: RunEngine): Promise<StartedContainer> {
    const projectDir = path.dirname(options.projectPath);
    const projectName = path.basename(options.projectPath, path.extname(options.projectPath));
    const profile = readProjectContainerProfile(options.projectPath, options.profileName);
    if (!profile) {
        throw new ContainerStartError('noProfile', options.profileName);
    }
    const settings = readProjectContainerSettings(fs.readFileSync(options.projectPath, 'utf8'));
    const dockerfile = path.resolve(projectDir, settings.dockerfile ?? 'Dockerfile');
    if (!fs.existsSync(dockerfile)) {
        throw new ContainerStartError('noDockerfile', dockerfile);
    }
    const dockerfileText = fs.readFileSync(dockerfile, 'utf8');
    // Visual Studio's DockerfileContext is relative to the project; without it the solution folder (its Dockerfiles copy Project/Project.csproj)
    const context = settings.context ? path.resolve(projectDir, settings.context.replace(/\\/g, path.sep)) : options.solutionDir;
    const tag = imageTag(projectName);
    const name = containerName(projectName);
    const ports = containerPorts(profile.environmentVariables, dockerfileText);
    const https = profile.useSSL && !!options.certificate;
    const effective = https ? profile : { ...profile, useSSL: false };

    await run(buildArgs({ dockerfile, context, stage: fastModeStage(dockerfileText, settings.fastModeStage), tag })).catch(error => {
        throw new ContainerStartError('build', String(error instanceof Error ? error.message : error));
    });
    await run(['rm', '-f', name]).catch(() => undefined);
    await run(runArgs({
        name, tag, projectDir, solutionDir: options.solutionDir,
        debuggerDir: options.debuggerDir,
        certificateDir: https ? options.certificate?.dir : undefined,
        userSecretsDir: options.userSecretsDir,
        environment: containerEnvironment(effective, ports, https ? options.certificate : undefined),
        environmentFiles: profile.containerRunEnvironmentFiles.map(file => path.resolve(projectDir, file)),
        ports: portArguments(effective, ports),
        extraArguments: joinArguments(settings.runArguments, profile.containerRunArguments),
    })).catch(error => {
        throw new ContainerStartError('run', String(error instanceof Error ? error.message : error));
    });
    return { engine: options.engine, name, profile, ports, https };
}
