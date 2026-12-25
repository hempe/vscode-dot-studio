vi.mock('vscode', () => {
    const watcher = () => ({ onDidCreate: vi.fn(), onDidChange: vi.fn(), onDidDelete: vi.fn(), dispose: vi.fn() });
    return {
        workspace: { createFileSystemWatcher: vi.fn(watcher), workspaceFolders: [], getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
        EventEmitter: class { event = vi.fn(); fire = vi.fn(); dispose = vi.fn(); },
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (fsPath: string) => ({ fsPath }) },
        commands: { executeCommand: vi.fn() },
    };
}, { virtual: true });

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi, type Mock } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Project } from '../../../../core/Project';
import { connectedServicesChildren } from '../../../../services/serviceReferences/referenceNodes';
import { NodeIdService } from '../../../../services/solution/nodeIdService';
import { parseMsbuildItems } from '../../../../services/project/items/projectItems';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { ShowAllFiles } from '../../../../services/solution/showAllFiles';
import { registerTreeNodeContributors } from '../../../../activation/contributions/treeNodes';

// The features' nodes (gRPC and OpenAPI references under Connected Services), as the activation registers them
let unregisterTreeNodes: () => void;
beforeAll(() => { unregisterTreeNodes = registerTreeNodeContributors(); });
afterAll(() => { unregisterTreeNodes(); });

describe('OpenAPI references in the tree', () => {
    let root: string;
    let dir: string;
    let projectPath: string;
    const doc = (name: string) => path.join(dir, 'OpenAPIs', name);

    const evaluation = (items: object) => parseMsbuildItems(JSON.stringify({ Items: items }), dir);

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'openapi-tree-')));
        dir = path.join(root, 'App');
        fs.mkdirSync(path.join(dir, 'OpenAPIs'), { recursive: true });
        projectPath = path.join(dir, 'App.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        fs.writeFileSync(path.join(dir, 'Program.cs'), '');
        fs.writeFileSync(doc('petstore.json'), '{}');
        fs.writeFileSync(doc('local.json'), '{}');
        vi.spyOn(ShowAllFiles, 'isOn').mockReturnValue(false);
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(evaluation({
            Compile: [{ Identity: 'Program.cs', FullPath: path.join(dir, 'Program.cs') }],
            Protobuf: [{ Identity: 'Protos\\greet.proto', FullPath: path.join(dir, 'Protos', 'greet.proto'), GrpcServices: 'Client' }],
            // Visual Studio's item, evaluated: SourceUri, with the CodeGenerator the package's item definition gives
            OpenApiReference: [
                { Identity: 'OpenAPIs\\petstore.json', FullPath: doc('petstore.json'), CodeGenerator: 'NSwagCSharp', Namespace: 'App.Pets', ClassName: 'PetsClient', SourceUri: 'https://example.com/petstore.json' },
                { Identity: 'OpenAPIs\\local.json', FullPath: doc('local.json'), CodeGenerator: 'NSwagCSharp' },
            ],
        }));
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); vi.restoreAllMocks(); });

    const newProject = async () => {
        const project = new Project(projectPath, { name: 'App', path: 'App.csproj', guid: 'g', typeGuid: 't' } as never);
        while (!project.isInitialized) {
            await new Promise(resolve => setTimeout(resolve, 5)); // deliberate: polls the condition (initialised), not a fixed wait
        }
        return project;
    };

    test('the evaluation reads the metadata of Visual Studio and dotnet openapi', () => {
        const items = evaluation({
            OpenApiReference: [
                { Identity: 'a.json', FullPath: doc('a.json'), SourceUrl: 'https://cli/a.json', Options: ' /x ', OutputPath: 'A.cs' },
            ],
        });
        expect(items?.openApi).toEqual([{ include: 'a.json', fullPath: doc('a.json'), sourceUri: 'https://cli/a.json', options: '/x', outputPath: 'A.cs' }]);
        expect(items?.isIncluded(doc('a.json'))).toBe(true);
    });

    test('Connected Services lists the gRPC references, then the OpenAPI ones; a reference with a source URL can be updated', async () => {
        const children = await (await newProject()).getRootChildren();
        expect(children[0]).toEqual(expect.objectContaining({ type: 'connectedServices', hasChildren: true }));
        expect(connectedServicesChildren(NodeIdService.parse(children[0].nodeId))).toEqual([
            expect.objectContaining({ type: 'grpcReference', name: 'greet.proto (Client)' }),
            { type: 'openApiReference', name: 'local.json (OpenAPI)', nodeId: NodeIdService.generateOpenApiReferenceId(projectPath, doc('local.json')), hasChildren: false },
            { type: 'openApiReference', name: 'petstore.json (OpenAPI)', nodeId: NodeIdService.generateOpenApiReferenceId(projectPath, doc('petstore.json')), hasChildren: false, contextValue: 'url' },
        ]);
    });

    test('only OpenAPI references: the Connected Services node is there; a Connected Services folder lists them', async () => {
        (ProjectItemsService.instance.get as Mock).mockReturnValue(evaluation({
            OpenApiReference: [{ Identity: 'OpenAPIs\\local.json', FullPath: doc('local.json') }],
        }));
        expect((await (await newProject()).getRootChildren())[0].type).toBe('connectedServices');

        const folder = path.join(dir, 'Connected Services');
        fs.mkdirSync(folder);
        const project = await newProject();
        expect((await project.getRootChildren()).find(child => child.name === 'Connected Services')).toEqual(expect.objectContaining({ type: 'folder', hasChildren: true }));
        expect((await project.getFolderChildren(folder)).map(child => child.name)).toEqual(['local.json (OpenAPI)']);
    });

    test('other nodes have no reference children', () => {
        expect(connectedServicesChildren(NodeIdService.parse(NodeIdService.generateFolderId(dir)))).toBeUndefined();
    });
});
