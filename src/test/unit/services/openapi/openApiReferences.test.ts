import * as path from 'path';
import {
    addOpenApiReference, describeChanges, documentFileName, documentRefusal, firstOpenApiNamespace, generatedCodePath, isExistingOpenApiReference,
    openApiPackages, openApiReferenceFor, readOpenApiMetadata, removeOpenApiReference, setOpenApiMetadata, sourceUriInProjectFile,
} from '../../../../services/openapi/openApiReferences';
import { DEFAULT_OPENAPI_SETTINGS } from '../../../../types/openApiReference';

const projectDir = path.resolve('/work/Client');
const doc = (name: string) => path.join(projectDir, 'OpenAPIs', name);
const settings = { ...DEFAULT_OPENAPI_SETTINGS, namespace: 'Client.Pets', className: 'PetsClient' };

const plain = [
    '<Project Sdk="Microsoft.NET.Sdk">',
    '  <PropertyGroup>',
    '    <TargetFramework>net10.0</TargetFramework>',
    '  </PropertyGroup>',
    '</Project>',
    '',
].join('\n');

describe('openApiReferenceFor', () => {
    test('a document in the project: Include relative, no Link', () => {
        expect(openApiReferenceFor(projectDir, doc('petstore.json'), settings, 'https://x/petstore.json')).toEqual({
            include: 'OpenAPIs\\petstore.json', settings, sourceUri: 'https://x/petstore.json',
        });
    });

    test('a document outside the project is linked into OpenAPIs, as Visual Studio does', () => {
        const outside = path.resolve('/work/api/swagger-v1.json');
        expect(openApiReferenceFor(projectDir, outside, settings)).toEqual({
            include: '..\\api\\swagger-v1.json', link: 'OpenAPIs\\swagger-v1.json', settings,
        });
    });
});

describe('addOpenApiReference', () => {
    test("writes Visual Studio's item in a new ItemGroup: attributes, SourceUri as a child", () => {
        const reference = openApiReferenceFor(projectDir, doc('petstore.json'), settings, 'https://x/petstore.json?a=1&b=2');
        expect(addOpenApiReference(plain, reference)).toBe([
            '<Project Sdk="Microsoft.NET.Sdk">',
            '  <PropertyGroup>',
            '    <TargetFramework>net10.0</TargetFramework>',
            '  </PropertyGroup>',
            '',
            '  <ItemGroup>',
            '    <OpenApiReference Include="OpenAPIs\\petstore.json" CodeGenerator="NSwagCSharp" Namespace="Client.Pets" ClassName="PetsClient">',
            '      <SourceUri>https://x/petstore.json?a=1&amp;b=2</SourceUri>',
            '    </OpenApiReference>',
            '  </ItemGroup>',
            '</Project>',
            '',
        ].join('\n'));
    });

    test('without source, class name and namespace: self-closing; Options as a child', () => {
        const reference = openApiReferenceFor(projectDir, doc('a.json'), { ...DEFAULT_OPENAPI_SETTINGS, options: '/UseBaseUrl:false' });
        const result = addOpenApiReference(plain, reference);
        expect(result).toContain([
            '    <OpenApiReference Include="OpenAPIs\\a.json" CodeGenerator="NSwagCSharp">',
            '      <Options>/UseBaseUrl:false</Options>',
            '    </OpenApiReference>',
        ].join('\n'));
        const bare = addOpenApiReference(plain, openApiReferenceFor(projectDir, doc('b.json'), DEFAULT_OPENAPI_SETTINGS));
        expect(bare).toContain('    <OpenApiReference Include="OpenAPIs\\b.json" CodeGenerator="NSwagCSharp" />');
    });

    test('goes after the last OpenApiReference of a plain ItemGroup, with its indentation and line ends', () => {
        const crlf = [
            '<Project Sdk="Microsoft.NET.Sdk">',
            '\t<ItemGroup>',
            '\t\t<OpenApiReference Include="OpenAPIs\\one.json" />',
            '\t</ItemGroup>',
            '\t<ItemGroup Condition="\'$(Configuration)\' == \'Debug\'">',
            '\t\t<OpenApiReference Include="OpenAPIs\\debug.json" />',
            '\t</ItemGroup>',
            '</Project>',
        ].join('\r\n');
        const result = addOpenApiReference(crlf, openApiReferenceFor(projectDir, doc('two.json'), DEFAULT_OPENAPI_SETTINGS));
        expect(result).toBe(crlf.replace(
            '\t\t<OpenApiReference Include="OpenAPIs\\one.json" />',
            '\t\t<OpenApiReference Include="OpenAPIs\\one.json" />\r\n\t\t<OpenApiReference Include="OpenAPIs\\two.json" CodeGenerator="NSwagCSharp" />'));
    });

    test('a linked document gets Link', () => {
        const result = addOpenApiReference(plain, openApiReferenceFor(projectDir, path.resolve('/work/api/s.json'), DEFAULT_OPENAPI_SETTINGS));
        expect(result).toContain('<OpenApiReference Include="..\\api\\s.json" CodeGenerator="NSwagCSharp" Link="OpenAPIs\\s.json" />');
    });
});

const vsMade = [
    '<Project Sdk="Microsoft.NET.Sdk">',
    '  <ItemGroup>',
    '    <!-- <OpenApiReference Include="OpenAPIs\\petstore.json" /> -->',
    '    <OpenApiReference Include="OpenAPIs\\petstore.json" CodeGenerator="NSwagCSharp" Namespace="Old.Ns" ClassName="OldClient">',
    '      <SourceUri>https://localhost:5001/swagger/v1/petstore.json?sig=a%2Bb</SourceUri>',
    '      <Options>/GenerateClientInterfaces:true</Options>',
    '    </OpenApiReference>',
    '    <OpenApiReference Include="OpenAPIs\\cli.json" SourceUrl="https://example.com/cli.json" />',
    '    <PackageReference Include="NSwag.ApiDescription.Client" Version="14.8.0" />',
    '  </ItemGroup>',
    '</Project>',
    '',
].join('\n');

describe('reading references', () => {
    test("Visual Studio's SourceUri child and dotnet openapi's SourceUrl attribute, as written", () => {
        expect(sourceUriInProjectFile(vsMade, projectDir, doc('petstore.json'))).toBe('https://localhost:5001/swagger/v1/petstore.json?sig=a%2Bb');
        expect(sourceUriInProjectFile(vsMade, projectDir, doc('cli.json'))).toBe('https://example.com/cli.json');
        expect(sourceUriInProjectFile(vsMade, projectDir, doc('none.json'))).toBeUndefined();
    });

    test('the metadata as written, attributes and children', () => {
        expect(readOpenApiMetadata(vsMade, projectDir, doc('petstore.json'))).toEqual({
            CodeGenerator: 'NSwagCSharp', Namespace: 'Old.Ns', ClassName: 'OldClient',
            SourceUri: 'https://localhost:5001/swagger/v1/petstore.json?sig=a%2Bb', Options: '/GenerateClientInterfaces:true',
        });
        expect(readOpenApiMetadata(vsMade, projectDir, doc('cli.json'))).toEqual({ SourceUrl: 'https://example.com/cli.json' });
    });

    test('an existing reference: evaluated, or listed in the project file', () => {
        expect(isExistingOpenApiReference([], vsMade, projectDir, doc('cli.json'))).toBe(true);
        expect(isExistingOpenApiReference([{ fullPath: doc('x.json') }], plain, projectDir, doc('x.json'))).toBe(true);
        expect(isExistingOpenApiReference([], plain, projectDir, doc('x.json'))).toBe(false);
    });
});

describe('setOpenApiMetadata', () => {
    test('changes attributes and children in place, removes emptied ones, adds new ones as attributes', () => {
        const result = setOpenApiMetadata(vsMade, projectDir, doc('petstore.json'), {
            Namespace: 'New.Ns', ClassName: '', Options: '/JsonLibrary:SystemTextJson', CodeGenerator: 'NSwagCSharp',
        });
        expect(result).toBe(vsMade
            .replace('Namespace="Old.Ns" ClassName="OldClient">', 'Namespace="New.Ns">')
            .replace('<Options>/GenerateClientInterfaces:true</Options>', '<Options>/JsonLibrary:SystemTextJson</Options>'));
        const options = setOpenApiMetadata(vsMade, projectDir, doc('petstore.json'), { Options: '' });
        expect(options).not.toContain('<Options>');
        expect(options).toContain('      <SourceUri>https://localhost:5001/swagger/v1/petstore.json?sig=a%2Bb</SourceUri>\n    </OpenApiReference>');
        const added = setOpenApiMetadata(vsMade, projectDir, doc('cli.json'), { Namespace: 'A&B', ClassName: '' });
        expect(added).toContain('<OpenApiReference Include="OpenAPIs\\cli.json" SourceUrl="https://example.com/cli.json" Namespace="A&amp;B" />');
    });

    test('nothing changes for a document the file does not list', () => {
        expect(setOpenApiMetadata(vsMade, projectDir, doc('other.json'), { Namespace: 'X' })).toBe(vsMade);
    });
});

describe('removeOpenApiReference', () => {
    test('removes the element with its children; the commented one stays', () => {
        const result = removeOpenApiReference(vsMade, projectDir, doc('petstore.json'));
        expect(result).not.toContain('Old.Ns');
        expect(result).toContain('<!-- <OpenApiReference Include="OpenAPIs\\petstore.json" /> -->');
        expect(result).toContain('cli.json');
    });

    test('the ItemGroup goes when left empty', () => {
        const one = addOpenApiReference(plain, openApiReferenceFor(projectDir, doc('a.json'), DEFAULT_OPENAPI_SETTINGS));
        expect(removeOpenApiReference(one, projectDir, doc('a.json'))).toBe(plain);
    });

    test('unchanged when no element lists the document', () => {
        expect(removeOpenApiReference(vsMade, projectDir, doc('nope.json'))).toBe(vsMade);
    });
});

describe('openApiPackages', () => {
    test('NSwag and, for the C# client with Newtonsoft (NSwag\'s default), Newtonsoft.Json; not the deprecated package', () => {
        expect(openApiPackages(DEFAULT_OPENAPI_SETTINGS, [])).toEqual(['NSwag.ApiDescription.Client', 'Newtonsoft.Json']);
    });

    test('System.Text.Json and TypeScript need no Newtonsoft.Json; referenced packages are left out', () => {
        expect(openApiPackages({ ...DEFAULT_OPENAPI_SETTINGS, options: '/GenerateClientInterfaces:true /JsonLibrary:SystemTextJson' }, [])).toEqual(['NSwag.ApiDescription.Client']);
        expect(openApiPackages({ ...DEFAULT_OPENAPI_SETTINGS, codeGenerator: 'NSwagTypeScript' }, [])).toEqual(['NSwag.ApiDescription.Client']);
        expect(openApiPackages(DEFAULT_OPENAPI_SETTINGS, ['nswag.apidescription.client', 'Newtonsoft.Json'])).toEqual([]);
    });
});

describe('documentFileName', () => {
    test("the URL's last segment, .json added when it has no extension", () => {
        expect(documentFileName('https://localhost:5001/swagger/v1/swagger.json')).toBe('swagger.json');
        expect(documentFileName('https://example.com/api/openapi.yaml?x=1')).toBe('openapi.yaml');
        expect(documentFileName('https://example.com/openapi/v1')).toBe('v1.json');
        expect(documentFileName('https://example.com/')).toBe('openapi.json');
        expect(documentFileName('https://example.com/a%20b.json')).toBe('a b.json');
    });

    test('YAML content without an extension gets .yaml', () => {
        expect(documentFileName('https://example.com/spec', 'openapi: 3.0.1\ninfo: {}\n')).toBe('spec.yaml');
    });
});

describe('documentRefusal', () => {
    test('accepts OpenAPI 3 and Swagger 2, JSON and YAML', () => {
        expect(documentRefusal(Buffer.from('{ "openapi": "3.0.1", "paths": {} }'))).toBeUndefined();
        expect(documentRefusal(Buffer.from('﻿{"swagger":"2.0"}'))).toBeUndefined();
        expect(documentRefusal(Buffer.from('# comment\nopenapi: "3.1.0"\npaths: {}\n'))).toBeUndefined();
    });

    test('refuses empty answers, web pages and other JSON', () => {
        expect(documentRefusal(Buffer.from('  '))).toMatch(/empty/);
        expect(documentRefusal(Buffer.from('<!DOCTYPE html><html>'))).toMatch(/web page/);
        expect(documentRefusal(Buffer.from('{ "name": "x" }'))).toMatch(/not an OpenAPI/);
        expect(documentRefusal(Buffer.from('hello'))).toMatch(/not an OpenAPI/);
    });
});

describe('describeChanges', () => {
    const v1 = JSON.stringify({
        openapi: '3.0.1',
        paths: { '/pets': { get: { operationId: 'List' }, post: { operationId: 'Add' } }, '/pets/{id}': { get: { operationId: 'Get' } } },
        components: { schemas: { Pet: { type: 'object' }, Old: { type: 'string' } } },
    });
    const v2 = JSON.stringify({
        openapi: '3.0.1',
        paths: { '/pets': { get: { operationId: 'List', summary: 'changed' } }, '/pets/{id}': { get: { operationId: 'Get' }, delete: { operationId: 'Delete' } } },
        components: { schemas: { Pet: { type: 'object', required: ['id'] }, New: { type: 'string' } } },
    });

    test('operations and schemas added, removed and changed', () => {
        expect(describeChanges(v1, v2)).toEqual({
            operationsAdded: ['DELETE /pets/{id}'], operationsRemoved: ['POST /pets'], operationsChanged: ['GET /pets'],
            schemasAdded: ['New'], schemasRemoved: ['Old'], schemasChanged: ['Pet'],
        });
    });

    test('Swagger 2 definitions count as schemas; undefined for documents that are not JSON', () => {
        expect(describeChanges('{"swagger":"2.0","definitions":{"A":{}}}', '{"swagger":"2.0","definitions":{}}')?.schemasRemoved).toEqual(['A']);
        expect(describeChanges('openapi: 3.0.1', 'openapi: 3.1.0')).toBeUndefined();
    });
});

describe('generatedCodePath', () => {
    test("NSwag's default under obj: <file>Client.cs, .ts for TypeScript; OutputPath when set", () => {
        expect(generatedCodePath(projectDir, doc('petstore.json'), {})).toBe(path.join(projectDir, 'obj', 'petstoreClient.cs'));
        expect(generatedCodePath(projectDir, doc('petstore.json'), { CodeGenerator: 'NSwagTypeScript' })).toBe(path.join(projectDir, 'obj', 'petstoreClient.ts'));
        expect(generatedCodePath(projectDir, doc('petstore.json'), { OutputPath: 'Pets\\PetsClient.cs' })).toBe(path.join(projectDir, 'obj', 'Pets', 'PetsClient.cs'));
    });
});

describe('firstOpenApiNamespace', () => {
    test("the first C# reference's namespace (NSwag writes ApiException only into its client); none without one", () => {
        expect(firstOpenApiNamespace(vsMade)).toBe('Old.Ns');
        expect(firstOpenApiNamespace(plain)).toBeUndefined();
        const typescriptFirst = vsMade.replace('<OpenApiReference Include="OpenAPIs\\petstore.json" CodeGenerator="NSwagCSharp" Namespace="Old.Ns"',
            '<OpenApiReference Include="OpenAPIs\\ts.json" CodeGenerator="NSwagTypeScript" Namespace="Ts" />\n    <OpenApiReference Include="OpenAPIs\\petstore.json" Namespace="Old.Ns"');
        expect(typescriptFirst).toContain('NSwagTypeScript');
        expect(firstOpenApiNamespace(typescriptFirst)).toBe('Old.Ns');
    });
});
