import { applyMenuContributions, buildMenuContributions, buildMenuNls, buildMenuReference, errorListMenuCommands, ERROR_LIST_COMMAND_PREFIX, ERROR_LIST_HAS_HELP, ERROR_LIST_ROW_SECTION, ERROR_LIST_VIEW_ID, contextMenus, flagMenus, menuCommands, MenuCommandAction, submenus, testProjectMenus, INCLUDED_ITEM, EXCLUDED_ITEM, MSBUILD_PROJECT, msbuildProjectOffers } from '../../../core/contextMenus';
import { NodeType } from '../../../types';
import { ERROR_LIST_ROW_SECTION as ROW_SECTION_OF_THE_ROWS, ErrorListRowContext } from '../../../types/errorList';

const packageJson = require('../../../../package.json');
const fs = require('fs');
const path = require('path');

describe('contextMenus', () => {
    test('package.json is up to date (run `npm run generate:menus`)', () => {
        expect(applyMenuContributions(packageJson)).toEqual(packageJson);
    });

    test('webview/context entries of other webviews (the NuGet manager\'s package rows) are kept', () => {
        const nuget = { command: 'shinobi.nuget.blockUpdates', when: "webviewId == 'shinobi.nugetPackageManager'", group: '01_updates@1' };
        const generated = applyMenuContributions({ contributes: { menus: { 'webview/context': [nuget] } } });
        expect(generated.contributes.menus['webview/context']).toContainEqual(nuget);
        expect(packageJson.contributes.menus['webview/context'].filter((entry: { command?: string }) => entry.command?.startsWith('shinobi.nuget.')).map((entry: { command: string }) => entry.command))
            .toEqual(['shinobi.nuget.blockUpdates', 'shinobi.nuget.allowUpdates']);
    });

    test('every command is used by at least one menu', () => {
        const used = new Set([
            ...Object.values(contextMenus).flat(2),
            ...Object.values(testProjectMenus).flat(2),
            ...flagMenus.flatMap(({ menus }) => Object.values(menus).flat(2)),
            ...Object.values(submenus).flatMap(submenu => submenu.groups.flat().map(item => typeof item === 'string' ? item : item.action)),
        ]);
        expect((Object.keys(menuCommands) as MenuCommandAction[]).filter(action => !used.has(action))).toEqual([]);
    });

    test('a key is bound to at most one command per node type', () => {
        const nodeTypes = Object.keys(contextMenus) as NodeType[];
        const bound = new Map<string, string>();

        for (const binding of buildMenuContributions().keybindings) {
            for (const nodeType of nodeTypes) {
                const types = binding.when.match(/\/\^\((.*)\)\$\//)![1].split('|');
                if (!types.includes(nodeType)) continue;
                const slot = `${binding.key} on ${nodeType}`;
                expect(bound.get(slot)).toBeUndefined();
                bound.set(slot, binding.command);
            }
        }

        expect(bound.get('delete on file')).toBe('shinobi.solutionExplorer.deleteFile');
        expect(bound.get('delete on solutionFolder')).toBe('shinobi.solutionExplorer.removeSolutionFolder');
        expect(bound.get('delete on project')).toBeUndefined();
    });

    test('menu entries keep the order and separators of the node type menu', () => {
        const projectEntries = buildMenuContributions().webviewContext
            .filter(entry => entry.when.endsWith(`nodeType == 'project' && contextValue != 'msbuild' && contextValue != 'unloaded' && contextValue != 'unavailable'`));

        expect(projectEntries.slice(0, 4)).toEqual([
            expect.objectContaining({ command: 'shinobi.solutionExplorer.editProjectFile', group: '01_group@1' }),
            expect.objectContaining({ command: 'shinobi.solutionExplorer.unloadProject', group: '01_group@2' }),
            expect.objectContaining({ submenu: 'shinobi.solutionExplorer.addToProject', group: '02_group@1' }),
            expect.objectContaining({ command: 'shinobi.solutionExplorer.cut', group: '03_group@1' }),
        ]);
    });

    test('Pack is offered on libraries, the startup library too, in its own group below Build', () => {
        const pack = buildMenuContributions().webviewContext.filter(entry => entry.command === 'shinobi.solutionExplorer.pack');
        expect(pack).toEqual([
            expect.objectContaining({ group: '09_group@1', when: expect.stringContaining("nodeType == 'project' && contextValue == 'library'") }),
            expect.objectContaining({ group: '09_group@1', when: expect.stringContaining("nodeType == 'project' && contextValue == 'startupLibrary'") }),
        ]);
    });

    test('Set as Startup Project is offered on every loaded .NET project but the startup project, libraries and test projects too, as in Visual Studio (#135)', () => {
        const { webviewContext } = buildMenuContributions();
        const valuesOf = (command: string) => webviewContext.filter(entry => entry.command === `shinobi.solutionExplorer.${command}`)
            .map(entry => /contextValue == '([^']+)'$/.exec(entry.when)?.[1]).sort();
        expect(valuesOf('setStartupProject')).toEqual(['executable', 'library', 'notStartable']);
        // First in its group, where it was
        expect(webviewContext.filter(entry => entry.command === 'shinobi.solutionExplorer.setStartupProject').every(entry => entry.group === '04_group@1')).toBe(true);
        // Launch settings stay on the projects that can start
        expect(valuesOf('openLaunchSettings')).toEqual(['executable', 'startup', 'startupWithProfiles']);
    });

    test('an unavailable project (its file is missing) offers only Remove and Copy Full Path, as in Visual Studio', () => {
        const projectEntries = buildMenuContributions().webviewContext.filter(entry => entry.when.includes(`nodeType == 'project'`));
        const unavailable = projectEntries.filter(entry => entry.when.includes(`contextValue == 'unavailable'`)).map(entry => entry.command);
        expect(unavailable).toEqual(['shinobi.solutionExplorer.removeProject', 'shinobi.solutionExplorer.copyFullPath']);
        expect(projectEntries.filter(entry => entry.command === 'shinobi.solutionExplorer.build' && !entry.when.includes("contextValue == 'msbuild'"))
            .every(entry => entry.when.includes(`contextValue != 'unavailable'`))).toBe(true);
    });

    test('an unloaded project gets its own menu instead of the project menu', () => {
        const projectEntries = buildMenuContributions().webviewContext.filter(entry => entry.when.includes(`nodeType == 'project'`));
        const unloaded = projectEntries.filter(entry => entry.when.includes(`contextValue == 'unloaded'`)).map(entry => entry.command);

        expect(unloaded).toEqual([
            'shinobi.solutionExplorer.reloadProject',
            'shinobi.solutionExplorer.editProjectFile',
            'shinobi.solutionExplorer.removeProject',
            'shinobi.solutionExplorer.deleteProject',
            'shinobi.solutionExplorer.copyFullPath',
            'shinobi.solutionExplorer.revealInExplorer',
            'shinobi.solutionExplorer.openInTerminal',
        ]);
        expect(projectEntries.filter(entry => entry.command === 'shinobi.solutionExplorer.build' && !entry.when.includes("contextValue == 'msbuild'"))
            .every(entry => entry.when.endsWith(`contextValue != 'unloaded' && contextValue != 'unavailable'`))).toBe(true);
    });

    test("Visual Studio's keys add items on a project or folder: Ctrl+Shift+A Add New Item, Shift+Alt+A Add Existing Item", () => {
        const bindings = buildMenuContributions().keybindings;
        const newItem = bindings.find(binding => binding.command === 'shinobi.solutionExplorer.addNewItem');
        const existingItem = bindings.find(binding => binding.command === 'shinobi.solutionExplorer.addExistingItem');
        expect(newItem).toEqual(expect.objectContaining({ key: 'ctrl+shift+a', mac: 'cmd+shift+a' }));
        expect(existingItem).toEqual(expect.objectContaining({ key: 'shift+alt+a' }));
        for (const binding of [newItem, existingItem]) {
            expect(binding?.when).toMatch(/project/);
            expect(binding?.when).toMatch(/folder/);
        }
    });

    test("on the solution and solution folders: Ctrl+Shift+A Add New Item, Shift+Alt+A Add Solution Item (Visual Studio's Add Existing Item)", () => {
        const bindings = buildMenuContributions().keybindings;
        const newItem = bindings.find(binding => binding.command === 'shinobi.solutionExplorer.addNewItem');
        const solutionItem = bindings.find(binding => binding.command === 'shinobi.solutionExplorer.addSolutionItem');
        expect(solutionItem).toEqual(expect.objectContaining({ key: 'shift+alt+a' }));
        for (const binding of [newItem, solutionItem]) {
            expect(binding?.when).toMatch(/\bsolution\b/);
            expect(binding?.when).toMatch(/solutionFolder/);
        }
        expect(solutionItem?.when).not.toMatch(/project/);
    });

    test('Properties (Alt+Enter) is the last group of the project menu, not on unloaded projects', () => {
        expect(contextMenus.project[contextMenus.project.length - 1]).toEqual(['properties']);
        expect(menuCommands.properties.key).toBe('alt+enter');
        const entries = buildMenuContributions().webviewContext.filter(entry => entry.command === 'shinobi.solutionExplorer.properties');
        expect(entries).toEqual([expect.objectContaining({ when: expect.stringMatching(/nodeType == 'project' && contextValue != 'msbuild' && contextValue != 'unloaded' && contextValue != 'unavailable'$/) })]);
        const groups = buildMenuContributions().webviewContext
            .filter(entry => entry.when.includes(`nodeType == 'project'`)).map(entry => entry.group);
        expect(groups.every(group => group <= entries[0].group)).toBe(true);
    });

    test('dependency categories get menus by context value', () => {
        const categoryEntries = buildMenuContributions().webviewContext
            .filter(entry => entry.when.includes(`nodeType == 'dependencyCategory'`))
            .map(entry => `${entry.when.match(/contextValue == '(\w+)'/)?.[1]}: ${entry.command}`);

        expect(categoryEntries).toEqual([
            'packages: shinobi.solutionExplorer.manageNuGetPackages',
            'packages: shinobi.solutionExplorer.addPackage',
            'packages: shinobi.solutionExplorer.restoreDependencies',
            'projects: shinobi.solutionExplorer.addProjectReference',
            'assemblies: shinobi.solutionExplorer.addAssemblyReference',
        ]);
    });

    it('offers service reference actions on projects, Connected Services and reference folders', () => {
        const { webviewContext } = buildMenuContributions();
        const when = (command: string) => webviewContext.filter(e => e.command === `shinobi.solutionExplorer.${command}`).map(e => e.when);
        expect(when('addServiceReference')).toEqual(expect.arrayContaining([
            expect.stringContaining("contextValue == 'connectedServices'"),
        ]));
        expect(buildMenuContributions().submenuItems['shinobi.solutionExplorer.addToProject'].map(item => item.command))
            .toContain('shinobi.solutionExplorer.addToProject.addServiceReference');
        expect(when('updateServiceReference')).toEqual([expect.stringContaining("nodeType == 'folder' && contextValue == 'serviceReference'")]);
        expect(when('removeServiceReference')).toEqual([expect.stringContaining("contextValue == 'serviceReference'")]);
    });

    it('offers Configure Service Reference... only on WCF reference folders, between Update and Remove, titled in English and Chinese', () => {
        const { webviewContext } = buildMenuContributions();
        const entries = webviewContext.filter(e => e.command === 'shinobi.solutionExplorer.configureServiceReference');
        expect(entries.map(e => e.when.replace(/^.*webviewSection == 'node' && /, ''))).toEqual(["nodeType == 'folder' && contextValue == 'serviceReference'"]);
        expect(entries.every(e => !/connectedServices|grpcReference/.test(e.when))).toBe(true);
        const order = webviewContext.filter(e => e.when.includes("contextValue == 'serviceReference'")).map(e => (e.command ?? '').replace('shinobi.solutionExplorer.', ''));
        expect(order.indexOf('configureServiceReference')).toBe(order.indexOf('updateServiceReference') + 1);
        expect(order.indexOf('removeServiceReference')).toBe(order.indexOf('configureServiceReference') + 1);
        const zh = require('../../../../package.nls.zh-cn.json');
        expect(zh['command.shinobi.solutionExplorer.configureServiceReference.title']).toBe('配置服务引用...');
    });

    it('offers Open and Remove on gRPC references, Update only on those added from a URL, Add on the Connected Services node', () => {
        const { webviewContext } = buildMenuContributions();
        const when = (command: string) => webviewContext.filter(e => e.command === `shinobi.solutionExplorer.${command}`).map(e => e.when.replace(/^.*webviewSection == 'node' && /, ''));
        expect(when('updateGrpcReference')).toEqual(["nodeType == 'grpcReference' && contextValue == 'url'"]);
        expect(when('removeGrpcReference')).toEqual(["nodeType == 'grpcReference'"]);
        expect(when('openFile')).toContain("nodeType == 'grpcReference'");
        expect(when('addServiceReference')).toContain("nodeType == 'connectedServices'");
    });

    it('offers the Debug submenu on projects that can be started, the startup project included', () => {
        const { webviewContext, submenus: generated, submenuItems } = buildMenuContributions();
        // VS Code ignores a submenu contributed twice to the same menu, so it comes once, for all three
        const debugMenu = webviewContext.filter(entry => entry.submenu === 'shinobi.solutionExplorer.debug');
        expect(debugMenu).toHaveLength(1);
        expect(debugMenu[0].when).toContain("nodeType == 'project' && contextValue =~ /^(executable|startup|startupWithProfiles)$/");
        expect(generated).toEqual(expect.arrayContaining([
            { id: 'shinobi.solutionExplorer.debug', label: '%submenu.shinobi.solutionExplorer.debug.label%' },
            { id: 'shinobi.solutionExplorer.entityFramework', label: '%submenu.shinobi.solutionExplorer.entityFramework.label%' },
            { id: 'shinobi.solutionExplorer.addAbove', label: '%submenu.shinobi.solutionExplorer.addAbove.label%' },
            { id: 'shinobi.solutionExplorer.addBelow', label: '%submenu.shinobi.solutionExplorer.addBelow.label%' },
        ]));
        expect(submenuItems['shinobi.solutionExplorer.debug'].map(item => item.command)).toEqual([
            'shinobi.solutionExplorer.startNewInstance',
            'shinobi.solutionExplorer.startWithoutDebugging',
            'shinobi.solutionExplorer.startWithHotReload',
        ]);
        // Only in the submenu: not offered on libraries, test projects or unloaded projects
        expect(webviewContext.some(entry => entry.command === 'shinobi.solutionExplorer.startWithHotReload')).toBe(false);
    });

    it('offers the Entity Framework submenu on loaded projects that reference Entity Framework Core or 6 or can be reverse engineered (C#)', () => {
        const { webviewContext, submenuItems } = buildMenuContributions();
        const entries = webviewContext.filter(entry => entry.submenu === 'shinobi.solutionExplorer.entityFramework');
        expect(entries).toHaveLength(1);
        expect(entries[0].when).toContain("nodeType == 'project' && hasEntityFrameworkMenu && contextValue != 'unloaded'");
        const items = submenuItems['shinobi.solutionExplorer.entityFramework'];
        expect(items.map(item => [item.command.replace('shinobi.solutionExplorer.', ''), item.when, item.group])).toEqual([
            ['reverseEngineer', 'canReverseEngineer', '01_group@1'],
            ['refreshFromDatabase', 'canReverseEngineer && hasEfptConfig', '01_group@2'],
            ['addMigration', 'hasMigrations', '02_group@3'],
            ['listMigrations', 'hasMigrations', '02_group@4'],
            ['updateDatabase', 'hasMigrations', '02_group@5'],
            ['generateScript', 'hasMigrations', '02_group@6'],
            ['enableMigrations', 'usesEntityFramework6', '02_group@7'],
            ['bundleMigrations', 'usesEntityFramework', '02_group@8'],
            ['removeMigration', 'usesEntityFramework', '02_group@9'],
            ['checkPendingModelChanges', 'usesEntityFramework', '02_group@10'],
            ['dbContextInfo', 'usesEntityFramework', '03_group@11'],
            ['optimizeDbContext', 'usesEntityFramework', '03_group@12'],
            ['dropDatabase', 'usesEntityFramework', '03_group@13'],
        ]);
    });

    describe("Visual Studio's Add submenu", () => {
        const titleOf = (command: string) => {
            const { commands } = buildMenuContributions();
            const nlsKey = commands.find(c => c.command === command)!.title.slice(1, -1);
            return require('../../../../package.nls.json')[nlsKey];
        };
        const itemsOf = (submenu: string) => buildMenuContributions().submenuItems[`shinobi.solutionExplorer.${submenu}`]
            .map(item => ({ title: titleOf(item.command), group: item.group.split('@')[0], ...(item.when ? { when: item.when } : {}) }));
        const addEntries = ['addNewItem', 'addExistingItem', 'addExistingItemAsLink', 'addFile', 'addFolder', 'addScaffoldedItem', 'addAspireOrchestratorSupport',
            'addNewProject', 'addExistingProject', 'addSolutionFolder', 'addSolutionItem'];

        it('holds the Add entries of projects, folders, the solution and solution folders: none are left at the top level there', () => {
            const { webviewContext } = buildMenuContributions();
            for (const nodeType of ['solution', 'solutionFolder', 'project', 'folder']) {
                const entries = webviewContext.filter(entry => entry.when.includes(`nodeType == '${nodeType}'`));
                expect(entries.filter(entry => addEntries.includes(entry.command?.replace('shinobi.solutionExplorer.', '') ?? ''))).toEqual([]);
                expect(entries.filter(entry => entry.command === 'shinobi.solutionExplorer.addServiceReference' && !entry.when.includes("contextValue == 'connectedServices'"))).toEqual([]);
            }
            const submenuOf = (nodeType: string) => webviewContext
                .filter(entry => entry.submenu?.startsWith('shinobi.solutionExplorer.addTo') && entry.when.includes(`nodeType == '${nodeType}'`))
                .map(entry => [entry.submenu!.replace('shinobi.solutionExplorer.', ''), entry.group]);
            expect(submenuOf('solution')).toEqual([['addToSolution', '01_group@1']]);
            expect(submenuOf('solutionFolder')).toEqual([['addToSolution', '01_group@1']]);
            expect(submenuOf('project')).toEqual([['addToProject', '02_group@1'], ['addToMsbuildProject', '02_group@1']]);
            expect(submenuOf('folder')).toEqual([['addToFolder', '01_group@1']]);
        });

        it('is contributed once for the solution and solution folders: VS Code drops a submenu contributed twice to the same menu', () => {
            const entries = buildMenuContributions().webviewContext.filter(entry => entry.submenu === 'shinobi.solutionExplorer.addToSolution');
            expect(entries).toHaveLength(1);
            expect(entries[0].when).toBe("webviewId =~ /^shinobi-solution-webview/ && webviewSection == 'node' && nodeType == 'solution'"
                + " || webviewId =~ /^shinobi-solution-webview/ && webviewSection == 'node' && nodeType == 'solutionFolder'");
        });

        it('no submenu is contributed twice to the webview context menu', () => {
            const submenuIds = buildMenuContributions().webviewContext.flatMap(entry => entry.submenu ? [entry.submenu] : []);
            expect(submenuIds).toEqual([...new Set(submenuIds)]);
        });

        it('is labelled Add, in English and Chinese', () => {
            const nls = require('../../../../package.nls.json');
            const zh = require('../../../../package.nls.zh-cn.json');
            for (const id of ['addToSolution', 'addToProject', 'addToMsbuildProject', 'addToFolder']) {
                expect(nls[`submenu.shinobi.solutionExplorer.${id}.label`]).toBe('Add');
                expect(zh[`submenu.shinobi.solutionExplorer.${id}.label`]).toBe('添加');
            }
        });

        it("on projects: Visual Studio's labels and order, Scaffolded Item in web projects, Aspire on web and worker projects", () => {
            expect(itemsOf('addToProject')).toEqual([
                { title: 'New Item...', group: '01_group' },
                { title: 'Existing Item...', group: '01_group' },
                { title: 'Existing Item As Link...', group: '01_group' },
                { title: 'New Scaffolded Item...', group: '01_group', when: 'inWebProject' },
                { title: 'New Folder', group: '01_group' },
                { title: 'New File', group: '01_group' },
                { title: 'Service Reference...', group: '02_group' },
                { title: '.NET Aspire Orchestrator Support...', group: '03_group', when: 'canAddAspireOrchestration' },
            ]);
        });

        it('on folders: the item entries, Scaffolded Item in web projects', () => {
            expect(itemsOf('addToFolder')).toEqual([
                { title: 'New Item...', group: '01_group' },
                { title: 'Existing Item...', group: '01_group' },
                { title: 'Existing Item As Link...', group: '01_group' },
                { title: 'New Scaffolded Item...', group: '01_group', when: 'inWebProject' },
                { title: 'New Folder', group: '01_group' },
                { title: 'New File', group: '01_group' },
            ]);
        });

        it('on the solution and solution folders: projects, items, solution folder', () => {
            expect(itemsOf('addToSolution')).toEqual([
                { title: 'New Project...', group: '01_group' },
                { title: 'Existing Project...', group: '01_group' },
                { title: 'New Item...', group: '02_group' },
                { title: 'Existing Item...', group: '02_group' },
                { title: 'New Solution Folder', group: '03_group' },
            ]);
        });

        it('on MSBuild projects that are not .NET projects: files and folders only', () => {
            expect(itemsOf('addToMsbuildProject')).toEqual([
                { title: 'Existing Item...', group: '01_group' },
                { title: 'New Folder', group: '01_group' },
                { title: 'New File', group: '01_group' },
            ]);
        });

        it('keeps the full title Add Service Reference... where it stays at the top level (Dependencies, Connected Services)', () => {
            expect(titleOf('shinobi.solutionExplorer.addServiceReference')).toBe('Add Service Reference...');
            expect(titleOf('shinobi.solutionExplorer.addToProject.addServiceReference')).toBe('Service Reference...');
        });

        it('is shown as Add > ... in the menu reference', () => {
            const reference = buildMenuReference();
            const project = reference.slice(reference.indexOf('## Project\n'), reference.indexOf('## Folder\n'));
            expect(project).toContain('| Add > New Item... | Ctrl+Shift+A (macOS: Cmd+Shift+A) |');
            expect(project).toContain('| Add > Service Reference... |  |');
            expect(project).toContain('| Add > New Scaffolded Item... |  | Web projects');
        });
    });

    it('offers Run Tests and Debug Tests on the solution and on everything in test projects', () => {
        const { webviewContext } = buildMenuContributions();
        const when = (command: string) => webviewContext
            .filter(entry => entry.command === `shinobi.solutionExplorer.${command}`)
            .map(entry => entry.when.replace(/^.*webviewSection == 'node' && /, ''));
        const expected = [
            "nodeType == 'solution'",
            "nodeType == 'project' && inTestProject",
            "nodeType == 'folder' && inTestProject",
            "nodeType == 'file' && inTestProject",
        ];
        expect(when('runTests')).toEqual(expected);
        expect(when('debugTests')).toEqual(expected);
    });

    it('offers Open in Terminal, Copy Full Path, Edit Project File and Add Existing Item like Visual Studio', () => {
        const { webviewContext } = buildMenuContributions();
        const nodeTypes = (command: string) => [...new Set(webviewContext
            .filter(entry => entry.command === `shinobi.solutionExplorer.${command}`)
            .map(entry => entry.when.match(/nodeType == '(\w+)'/)![1]))];
        expect(nodeTypes('openInTerminal')).toEqual(['solution', 'project', 'folder']);
        expect([...nodeTypes('copyFullPath')].sort()).toEqual(['file', 'folder', 'generatedFile', 'project', 'solution', 'solutionItem']);
        expect(nodeTypes('editProjectFile')).toEqual(['project']);
        expect(nodeTypes('manageUserSecrets')).toEqual(['project']);
        expect(nodeTypes('publish')).toEqual(['project']);
        expect(nodeTypes('configurationManager')).toEqual(['solution']);
        expect(nodeTypes('startupProjects')).toEqual(['solution']);
        expect(nodeTypes('codeCleanup')).toEqual(['solution', 'project', 'folder', 'file']);
        expect(nodeTypes('syncNamespaces')).toEqual(['project', 'folder']);
    });

    describe('solution filters and unloaded projects', () => {
        const entries = (command: string) => buildMenuContributions().webviewContext
            .filter(entry => entry.command === `shinobi.solutionExplorer.${command}`)
            .map(entry => ({ group: entry.group, when: entry.when.replace(/^.*webviewSection == 'node' && /, '') }));

        it('offers Show Unloaded Projects on a solution with hidden unloaded projects, Hide Unloaded Projects once they show', () => {
            expect(entries('showUnloadedProjects')).toEqual([{ group: '04_group@1', when: "nodeType == 'solution' && hasUnloadedProjects && !showsUnloaded && !showsAllFiles" }]);
            expect(entries('hideUnloadedProjects')).toEqual([{ group: '04_group@1', when: "nodeType == 'solution' && hasUnloadedProjects && showsUnloaded && !showsAllFiles" }]);
        });

        it('offers Save As Solution Filter... on a solution with unloaded projects or an open filter, after Show/Hide (none while Show All Files shows everything)', () => {
            const save = entries('saveAsSolutionFilter');
            expect(save.map(entry => entry.when)).toEqual([
                "nodeType == 'solution' && hasUnloadedProjects && !showsUnloaded && !showsAllFiles",
                "nodeType == 'solution' && hasUnloadedProjects && showsUnloaded && !showsAllFiles",
                "nodeType == 'solution' && hasUnloadedProjects && showsAllFiles",
                "nodeType == 'solution' && filterOpen && !hasUnloadedProjects",
            ]);
            expect(save.map(entry => entry.group)).toEqual(['04_group@2', '04_group@2', '04_group@1', '04_group@1']);
        });

        it('keeps the build group before the new group and Save Solution As... after the solution menu', () => {
            expect(entries('build').find(entry => entry.when === "nodeType == 'solution'")?.group).toBe('03_group@1');
            expect(entries('codeCleanup').find(entry => entry.when === "nodeType == 'solution'")?.group).toBe('05_group@1');
            expect(entries('saveSolutionAs')).toEqual([{ group: '09_group@1', when: "nodeType == 'solution' && contextValue == 'unsaved'" }]);
        });

        it('offers Load Direct Dependencies and Load Entire Dependency Tree on loaded projects with unloaded dependencies, after Unload Project', () => {
            const loaded = "nodeType == 'project' && hasUnloadedDependencies && contextValue != 'unloaded' && contextValue != 'unavailable'";
            expect(entries('loadDirectDependencies')).toEqual([{ group: '01_group@3', when: loaded }]);
            expect(entries('loadEntireDependencyTree')).toEqual([{ group: '01_group@4', when: loaded }]);
        });

        it('names the conditions in the menu reference', () => {
            const reference = buildMenuReference();
            const solution = reference.slice(reference.indexOf('## Solution\n'), reference.indexOf('## Solution folder\n'));
            expect(solution).toContain('| Show Unloaded Projects |');
            expect(solution).toContain('| Save As Solution Filter... |');
            const project = reference.slice(reference.indexOf('## Project\n'), reference.indexOf('## Folder\n'));
            expect(project).toContain('| Load Entire Dependency Tree |');
        });
    });

    test('docs/context-menus.md is up to date (run `npm run generate:menus`)', () => {
        const reference = fs.readFileSync(path.join(__dirname, '../../../../docs/context-menus.md'), 'utf8');
        expect(reference).toBe(buildMenuReference());
    });

    test('the menu reference explains every command of a node type, with its key and conditions', () => {
        const reference = buildMenuReference();
        const project = reference.slice(reference.indexOf('## Project\n'), reference.indexOf('## Folder\n'));

        expect(project).toContain('| Edit Project File |  | Opens the project file (`.csproj`) in the editor, like double-clicking the project. |');
        expect(project).toContain('| Rename | F2 |');
        expect(project).toContain('**On projects that can be started**');
        expect(project).toContain('| Debug > Start New Instance |  |');
        expect(project).toContain('**In test projects**');
        expect(reference).toContain('| Delete | Delete (macOS: Cmd+Backspace) |');
        expect(reference).not.toContain('## temporary');
    });
});

describe('Error List row menu (issue #137)', () => {
    const entries = () => buildMenuContributions().webviewContext.filter(entry => entry.command?.startsWith(ERROR_LIST_COMMAND_PREFIX));
    const titleOf = (command: string) => errorListMenuCommands[command.slice(ERROR_LIST_COMMAND_PREFIX.length) as keyof typeof errorListMenuCommands].title;

    test('offers Copy, Show Error Help and Go To Location on Error List rows, in that order', () => {
        expect(entries().map(entry => titleOf(entry.command!))).toEqual(['Copy', 'Show Error Help', 'Go To Location']);
        for (const entry of entries()) {
            expect(entry.when).toMatch(new RegExp(`^webviewId == '${ERROR_LIST_VIEW_ID.replace('.', '\\.')}' && webviewSection == '${ERROR_LIST_ROW_SECTION}'`));
        }
    });

    test('the menu is for the section and key the rows set (types/errorList.ts)', () => {
        expect(ERROR_LIST_ROW_SECTION).toBe(ROW_SECTION_OF_THE_ROWS);
        const context: Record<keyof ErrorListRowContext, unknown> = { webviewSection: 0, errorListRowId: 0, errorListHasHelp: 0, preventDefaultContextMenuItems: 0 };
        expect(Object.keys(context)).toContain(ERROR_LIST_HAS_HELP);
    });

    test('Show Error Help only on rows with a help link', () => {
        const help = entries().find(entry => entry.command === `${ERROR_LIST_COMMAND_PREFIX}showErrorHelp`)!;
        expect(help.when).toMatch(new RegExp(` && ${ERROR_LIST_HAS_HELP}$`));
        expect(entries().filter(entry => entry.when.includes(ERROR_LIST_HAS_HELP))).toHaveLength(1);
    });

    test('its commands are contributed, hidden from the command palette, titled in package.nls.json, and get no key binding (Ctrl+C is the page\'s copy)', () => {
        const ids = Object.keys(errorListMenuCommands).map(action => ERROR_LIST_COMMAND_PREFIX + action);
        const contributions = buildMenuContributions();
        expect(contributions.commands.filter(c => ids.includes(c.command)).map(c => c.title)).toEqual(ids.map(id => `%command.${id}.title%`));
        expect(contributions.commandPalette.filter(c => ids.includes(c.command))).toEqual(ids.map(command => ({ command, when: 'false' })));
        expect(contributions.keybindings.filter(k => ids.includes(k.command))).toEqual([]);
        const nls = buildMenuNls();
        expect(ids.map(id => nls[`command.${id}.title`])).toEqual(['Copy', 'Show Error Help', 'Go To Location']);
    });

    test('keeps the hand-written Error List commands (Show Error List)', () => {
        const generated = applyMenuContributions({ contributes: { commands: [{ command: 'shinobi.errorList.show', title: 'x' }], menus: {} } });
        expect(generated.contributes.commands).toContainEqual({ command: 'shinobi.errorList.show', title: 'x' });
    });

    test('is in the menu reference with Ctrl+C on Copy', () => {
        const reference = buildMenuReference();
        const section = reference.slice(reference.indexOf('## Error List\n'));
        expect(section).toMatch(/\| Copy \| Ctrl\+C \(macOS: Cmd\+C\) \|/);
        expect(section).toContain('| Show Error Help |  |');
        expect(section).toContain('| Go To Location |  |');
    });
});

describe('Exclude From Project and Include In Project', () => {
    test('are offered on included items and excluded ones respectively, never both', () => {
        expect(contextMenus[`file.${INCLUDED_ITEM}`]!.flat()).toEqual(['excludeFromProject']);
        expect(contextMenus[`file.${EXCLUDED_ITEM}`]!.flat()).toEqual(['includeInProject']);
        expect(contextMenus.file.flat()).not.toContain('excludeFromProject');
    });

    test('have a group of their own between Copy/Cut/Paste and Rename/Delete', () => {
        const entries = buildMenuContributions().webviewContext;
        const group = (nodeType: string, command: string) => entries
            .filter(entry => entry.command === `shinobi.solutionExplorer.${command}` && entry.when.includes(`nodeType == '${nodeType}'`))
            .map(entry => entry.group);
        for (const nodeType of ['file', 'folder']) {
            // Group 2 is F#'s Add Above / Add Below / Move Up / Move Down
            expect(group(nodeType, 'paste')).toEqual(['03_group@3']);
            expect(group(nodeType, 'excludeFromProject')).toEqual(['04_group@1']);
            expect(group(nodeType, 'includeInProject')).toEqual(['04_group@1']);
            expect(group(nodeType, 'rename')).toEqual(['05_group@1']);
            expect(group(nodeType, 'deleteFile')).toEqual(['05_group@2']);
        }
    });
});

describe('F# compile order', () => {
    const entries = () => buildMenuContributions().webviewContext;
    const of = (key: string, nodeType: string) => entries()
        .filter(entry => (entry.command ?? entry.submenu) === `shinobi.solutionExplorer.${key}` && entry.when.includes(`nodeType == '${nodeType}'`))
        .map(entry => ({ group: entry.group, when: entry.when.replace(/^.*nodeType == '[^']+' && /, '') }));

    test('compiled F# files have Add Above, Add Below, Move Up and Move Down in one group below Open, as in Visual Studio', () => {
        expect(of('addAbove', 'file')).toEqual([{ group: '02_group@1', when: 'inCompileOrder' }]);
        expect(of('addBelow', 'file')).toEqual([{ group: '02_group@2', when: 'inCompileOrder' }]);
        expect(of('moveUp', 'file')).toEqual([{ group: '02_group@3', when: 'canMoveUp' }]);
        expect(of('moveDown', 'file')).toEqual([{ group: '02_group@4', when: 'canMoveDown' }]);
    });

    test('folders of F# projects move up and down (with all their files)', () => {
        expect(of('moveUp', 'folder')).toEqual([{ group: '02_group@1', when: 'canMoveUp' }]);
        expect(of('moveDown', 'folder')).toEqual([{ group: '02_group@2', when: 'canMoveDown' }]);
        expect(of('addAbove', 'folder')).toEqual([]);
    });

    test('Alt+Up and Alt+Down act on the focused file or folder', () => {
        const keys = buildMenuContributions().keybindings.filter(binding => /move(Up|Down)$/.test(binding.command));
        expect(keys).toEqual([
            { command: 'shinobi.solutionExplorer.moveUp', key: 'alt+up', when: 'shinobi.solutionExplorer.focusedNodeType =~ /^(file|folder)$/' },
            { command: 'shinobi.solutionExplorer.moveDown', key: 'alt+down', when: 'shinobi.solutionExplorer.focusedNodeType =~ /^(file|folder)$/' },
        ]);
    });
});

describe('Code Cleanup in the editor', () => {
    test('has a palette command for C# files and the chord Ctrl+K Ctrl+E, listed in the shortcuts page', () => {
        const binding = (packageJson.contributes.keybindings as { command: string; key: string; mac?: string; when: string }[])
            .find(b => b.command === 'shinobi.codeCleanup.file');
        expect(binding).toMatchObject({ key: 'ctrl+k ctrl+e', mac: 'cmd+k cmd+e', when: 'editorTextFocus && editorLangId == csharp' });
        expect((packageJson.contributes.commands as { command: string }[]).some(c => c.command === 'shinobi.codeCleanup.file')).toBe(true);
        const palette = (packageJson.contributes.menus.commandPalette as { command: string; when: string }[])
            .find(entry => entry.command === 'shinobi.codeCleanup.file');
        expect(palette?.when).toBe('editorLangId == csharp');
    });
});

describe('docs/keyboard-shortcuts.md', () => {
    test('lists every key binding the extension contributes', () => {
        const page = fs.readFileSync(path.join(__dirname, '../../../../docs/keyboard-shortcuts.md'), 'utf8');
        const keyName = (key: string) => key.split(' ').map(chord => chord.split('+').map(part =>
            ({ ctrl: 'Ctrl', cmd: 'Cmd', shift: 'Shift', alt: 'Alt', delete: 'Delete', backspace: 'Backspace', enter: 'Enter', up: 'Up', down: 'Down' } as Record<string, string>)[part]
            ?? part.toUpperCase()).join('+')).join(', ');
        const missing = (packageJson.contributes.keybindings as { key: string; mac?: string }[])
            .flatMap(binding => [binding.key, ...(binding.mac && binding.mac !== binding.key ? [binding.mac] : [])])
            .map(keyName)
            .filter(key => !page.includes(key));
        expect(missing).toEqual([]);
    });
});

describe('docs/settings.md', () => {
    test('describes every setting and every default the extension changes', () => {
        const page = fs.readFileSync(path.join(__dirname, '../../../../docs/settings.md'), 'utf8');
        const settings = (packageJson.contributes.configuration as { properties: Record<string, unknown> }[]).flatMap(group => Object.keys(group.properties));
        const defaults = Object.keys(packageJson.contributes.configurationDefaults);
        expect([...settings, ...defaults].filter(setting => !page.includes(`\`${setting}\``))).toEqual([]);
    });
});

describe('MSBuild projects that are not .NET projects (.sqlproj, .esproj, .shproj, .dcproj...)', () => {
    const projectEntries = () => buildMenuContributions().webviewContext.filter(entry => entry.when.includes(`nodeType == 'project'`));
    const commandsFor = (contextValue: string) => projectEntries()
        .filter(entry => entry.when.includes(`contextValue == '${contextValue}'`))
        .map(entry => entry.command?.replace('shinobi.solutionExplorer.', ''));

    test('get their own menu: build, the project file, unload and remove, the terminal; no NuGet, references, properties or run', () => {
        const menu = commandsFor(MSBUILD_PROJECT);
        expect(menu).toEqual(expect.arrayContaining(['editProjectFile', 'unloadProject', 'build', 'rebuild', 'clean', 'removeProject', 'openInTerminal', 'copyFullPath', 'revealInExplorer']));
        for (const absent of ['manageNuGetPackages', 'properties', 'pack', 'publish', 'setStartupProject', 'debug', 'addNewItem', 'manageUserSecrets', 'syncNamespaces', 'codeCleanup']) {
            expect(menu).not.toContain(absent);
        }
    });

    test('the .NET project menu is not offered on them', () => {
        const nuget = projectEntries().filter(entry => entry.command === 'shinobi.solutionExplorer.manageNuGetPackages');
        expect(nuget.length).toBeGreaterThan(0);
        expect(nuget.every(entry => entry.when.includes(`contextValue != '${MSBUILD_PROJECT}'`))).toBe(true);
    });

    test('key bindings of .NET project commands are turned away on them (Alt+Enter Properties, Ctrl+Shift+A Add New Item)', () => {
        expect(msbuildProjectOffers('properties')).toBe(false);
        expect(msbuildProjectOffers('addNewItem')).toBe(false);
        expect(msbuildProjectOffers('addExistingItem')).toBe(true);
        expect(msbuildProjectOffers('build')).toBe(true);
    });

    test('Rename is on them, as on every project in Visual Studio, and F2 gets through', () => {
        expect(commandsFor(MSBUILD_PROJECT)).toContain('rename');
        expect(msbuildProjectOffers('rename')).toBe(true);
    });
});

describe('file Properties (F4)', () => {
    const entries = () => buildMenuContributions().webviewContext.filter(entry => entry.command === 'shinobi.solutionExplorer.fileProperties');

    test('is the last entry of the menu of a file, not of a missing one nor of other nodes', () => {
        expect(entries().map(entry => entry.when)).toEqual([
            "webviewId =~ /^shinobi-solution-webview/ && webviewSection == 'node' && nodeType == 'file' && contextValue != 'missing'",
        ]);
        const fileGroups = buildMenuContributions().webviewContext
            .filter(entry => entry.when.includes("nodeType == 'file'") && entry.when.includes("contextValue != 'missing'") && !/inTestProject|inCompileOrder|canMove/.test(entry.when))
            .map(entry => entry.group);
        expect(fileGroups[fileGroups.length - 1]).toBe(entries()[0].group);
        expect(fileGroups.every(group => group <= entries()[0].group)).toBe(true);
    });

    test('F4 acts only on a focused file; Alt+Enter on a project still opens the project Properties', () => {
        const bindings = buildMenuContributions().keybindings;
        expect(bindings.filter(binding => binding.key === 'f4')).toEqual([
            { command: 'shinobi.solutionExplorer.fileProperties', key: 'f4', when: 'shinobi.solutionExplorer.focusedNodeType =~ /^(file)$/' },
        ]);
        expect(bindings.filter(binding => binding.key === 'alt+enter')).toEqual([
            { command: 'shinobi.solutionExplorer.properties', key: 'alt+enter', when: 'shinobi.solutionExplorer.focusedNodeType =~ /^(project)$/' },
        ]);
    });
});
