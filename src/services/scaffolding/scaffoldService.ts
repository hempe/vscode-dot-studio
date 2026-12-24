import * as path from 'path';
import { t } from '../../core/i18n';
import { ScaffoldRequest } from '../../types/scaffolding';
import { ProcessResult } from '../tools/dotnetTools';
import {
    BLAZOR_GENERATED_FOLDER, NameProblem, PROVIDER_PACKAGES, blazorPagesFolder, blazorTemplateFiles, codegeneratorArgs, generatedFiles, generatedMainFile,
    nameProblem, packageVersion, requiredPackages, runsCodeGenerator, scaffoldFailure, scaffolder,
} from './scaffolders';
import { UnregisteredIdentityContext } from './identityRegistration';

/** What scaffolding needs from VS Code, dotnet and NuGet; replaced in tests */
export interface ScaffoldDeps {
    /** The generator is there (restored from the tool manifest, or installed after asking): the shared .NET tools offer */
    ensureTool(projectDir: string): Promise<boolean>;
    /** The namespace of a folder of the project (RootNamespace + folders), as Add New Item names it */
    namespaceOf(projectPath: string, folder: string): Promise<string | undefined>;
    /** A modal question with a detail; true when `button` was pressed */
    ask(message: string, detail: string, button: string): Promise<boolean>;
    progress<T>(title: string, task: () => Promise<T>): Promise<T>;
    /** The project's own package references */
    projectPackages(projectPath: string): Promise<{ id: string; version: string }[]>;
    /** The package references of the projects it references (directly or through others) */
    referencedProjectPackages(projectPath: string): Promise<{ id: string; version: string }[]>;
    framework(projectPath: string): Promise<string | undefined>;
    /** The versions a package has on the configured feeds ([] when unknown) */
    versions(packageId: string): Promise<string[]>;
    installPackages(projectPath: string, packages: { id: string; version?: string }[]): Promise<{ success: boolean; message: string }[]>;
    /** Runs `dotnet <args>` in `cwd` */
    dotnet(args: string[], cwd: string): Promise<ProcessResult>;
    log(text: string): void;
    exists(file: string): boolean;
    /** A file's text, undefined when it cannot be read */
    readText(file: string): string | undefined;
    writeText(file: string, text: string): Promise<void>;
    /** Moves a file, creating the target's folder */
    move(from: string, to: string): Promise<void>;
    open(file: string): Promise<void>;
    refresh(projectPath: string): Promise<void>;
    /** Identity's DbContext that the project's code does not register (#151: the Identity scaffolder leaves it out) */
    unregisteredIdentityContext(projectPath: string): Promise<UnregisteredIdentityContext | undefined>;
}

export type ScaffoldOutcome = { readonly kind: 'done' } | { readonly kind: 'cancelled' } | { readonly kind: 'error'; readonly message: string };

export function nameProblemText(problem: NameProblem): string {
    switch (problem) {
        case 'empty': return t('Enter a name.');
        case 'identifier': return t('The name must be a valid C# identifier (letters, digits and _, not starting with a digit).');
        case 'controllerSuffix': return t("A controller's name must end with 'Controller'.");
        case 'componentCase': return t("A component's name must start with an uppercase letter.");
    }
}

export function unregisteredIdentityText({ file, context, line }: UnregisteredIdentityContext): string {
    const reason = t("{0} registers Identity with AddEntityFrameworkStores<{1}>() but does not register {1} (Identity's scaffolder leaves this line out in a project that has AddDbContext lines). Microsoft's generator cannot start the app this way and fails for every Entity Framework scaffolder.", file, context);
    return line
        ? `${reason} ${t('Add this line to {0} before the Identity registration, then try again:', file)}\n\n${line}`
        : `${reason} ${t('Register {0} in {1} with AddDbContext (its database provider and connection string) before the Identity registration, then try again.', context, file)}`;
}

/** The clicked folder relative to the project, with `/` ('' for the project folder) */
export function relativeFolder(projectPath: string, folder: string): string {
    return path.relative(path.dirname(projectPath), folder).split(path.sep).join('/');
}

/**
 * Add New Scaffolded Item: checks the request, installs the generator (asks first) and the packages the project needs (asks first, as
 * Visual Studio does), runs `dotnet aspnet-codegenerator` into the clicked folder and opens what it wrote. An error keeps the wizard open.
 */
export async function runScaffold(projectPath: string, folder: string, request: ScaffoldRequest, deps: ScaffoldDeps): Promise<ScaffoldOutcome> {
    const info = scaffolder(request.scaffolder);
    const projectDir = path.dirname(projectPath);
    const projectName = path.basename(projectPath, path.extname(projectPath));
    const outDir = relativeFolder(projectPath, folder);
    const error = (message: string): ScaffoldOutcome => ({ kind: 'error', message });

    if (info.needsName) {
        const problem = nameProblem(info.id, request.name ?? '');
        if (problem) {
            return error(nameProblemText(problem));
        }
        request = { ...request, name: request.name!.trim() };
    }
    if (((info.usesEntityFramework && info.id !== 'identity') || info.needsModel) && !request.model?.trim()) {
        return error(t('Choose a model class.'));
    }
    if (info.usesEntityFramework && !request.dbContext?.trim()) {
        return error(t('Choose a DbContext class or enter the name of a new one.'));
    }
    // The generator gets the DbContexts from the app's services: with Identity's DbContext unregistered the app does not build and every
    // Entity Framework scaffolder fails with "Unable to resolve service for type DbContextOptions<...>" (#151). Identity itself still runs.
    if (info.usesEntityFramework && info.id !== 'identity') {
        const unregistered = await deps.unregisteredIdentityContext(projectPath);
        if (unregistered) {
            return error(unregisteredIdentityText(unregistered));
        }
    }
    const mainFile = generatedMainFile(request, outDir);
    // The Razor components are written into Components/Pages/<Model>Pages first, then moved into the folder
    const blazorFolder = `${BLAZOR_GENERATED_FOLDER}/${blazorPagesFolder(request.model)}`;
    const blazorTarget = outDir ? `${outDir}/${blazorPagesFolder(request.model)}` : blazorPagesFolder(request.model);
    const moveBlazor = info.id === 'razorComponentsEf' && blazorFolder !== blazorTarget;
    const blazorFiles = info.id === 'razorComponentsEf' ? blazorTemplateFiles(request.template) : [];
    const mustNotExist = [...generatedFiles(request, outDir), ...(moveBlazor ? blazorFiles.map(file => `${blazorFolder}/${file}`) : [])];
    const existing = mustNotExist.find(file => deps.exists(path.join(projectDir, file)));
    if (existing) {
        return error(t('{0} exists already.', existing));
    }

    if (runsCodeGenerator(info.id) && !await deps.ensureTool(projectDir)) {
        return { kind: 'cancelled' };
    }

    const provider = request.provider ?? 'sqlserver';
    const own = await deps.projectPackages(projectPath);
    const fromReferences = await deps.referencedProjectPackages(projectPath);
    const has = (list: readonly { id: string }[], id: string) => list.some(p => p.id.toLowerCase() === id.toLowerCase());
    // The provider may come with a referenced project (the DbContext lives there); the other packages are needed in the project itself
    const missing = requiredPackages({ ...request, provider }).filter(id => !has(own, id) && !(id === PROVIDER_PACKAGES[provider] && has(fromReferences, id)));
    if (missing.length > 0) {
        const framework = await deps.framework(projectPath);
        const packages = await deps.progress(t('Looking up package versions...'), () => Promise.all(missing.map(async id =>
            ({ id, version: packageVersion(id, await deps.versions(id).catch(() => []), framework, [...own, ...fromReferences]) }))));
        if (!await deps.ask(t('Scaffolding adds these packages to {0}:', projectName),
            packages.map(p => p.version ? `${p.id} ${p.version}` : p.id).join('\n'), t('Add Packages'))) {
            return { kind: 'cancelled' };
        }
        const results = await deps.progress(t('Adding packages to {0}...', projectName), () => deps.installPackages(projectPath, packages));
        results.forEach(result => deps.log(result.message));
        const failed = results.find(result => !result.success);
        if (failed) {
            return error(t('Adding the packages failed: {0}', failed.message));
        }
    }

    const args = codegeneratorArgs(request, projectPath, outDir, runsCodeGenerator(info.id) ? await deps.namespaceOf(projectPath, folder) : undefined);
    // The blazor generator (10.0) overwrites Components/Pages/NotFound.razor with its own: yours comes back afterwards
    const notFound = path.join(projectDir, ...BLAZOR_GENERATED_FOLDER.split('/'), 'NotFound.razor');
    const notFoundBefore = info.id === 'razorComponentsEf' && deps.exists(notFound) ? deps.readText(notFound) : undefined;
    deps.log(`dotnet ${args.join(' ')}`);
    const result = await deps.progress(t('Scaffolding {0}...', t(info.name)), () => deps.dotnet(args, projectDir));
    deps.log(result.output);
    if (notFoundBefore !== undefined && deps.readText(notFound) !== notFoundBefore) {
        await deps.writeText(notFound, notFoundBefore);
    }
    const failure = scaffoldFailure(result.code, result.output);
    if (failure) {
        return error(t('Scaffolding failed: {0}', failure));
    }
    if (moveBlazor) {
        for (const file of blazorFiles) {
            const from = path.join(projectDir, ...blazorFolder.split('/'), file);
            if (deps.exists(from)) {
                await deps.move(from, path.join(projectDir, ...blazorTarget.split('/'), file));
            }
        }
    }
    await deps.refresh(projectPath);
    const opened = path.join(projectDir, mainFile);
    if (deps.exists(opened)) {
        await deps.open(opened);
    }
    return { kind: 'done' };
}
