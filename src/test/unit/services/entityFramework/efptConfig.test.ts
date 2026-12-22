import * as fs from 'fs';
import * as path from 'path';
import {
    applyToConfig, codeGenerationMode, configFileNames, defaultOptions, efcptArgs, efcptMajor, newEfptConfig, optionsFromConfig, parseEfptConfig, parseSchemaObjects,
    optionsProblems, schemaListConfig, selectionFromConfig, serializeEfptConfig, sqliteConnectionString, suggestContextName, toCliConfig, unsupportedOptions,
} from '../../../../services/entityFramework/efptConfig';

// efpt.config.json files made by EF Core Power Tools for Visual Studio, from its repository (github.com/ErikEJ/EFCorePowerTools, MIT):
// test/EfPlayground/EfPlayground (Northwind on SQL Server, with views, procedures and functions), test/ScaffoldingTester/ConsoleApp (Chinook)
// and test/ScaffoldingTester/PostgresTester
const fixture = (name: string) => fs.readFileSync(path.join(__dirname, '../../../../__fixtures__/efpt-config', name), 'utf8');

describe('efpt.config.json', () => {
    it.each(['northwind.efpt.config.json', 'chinook.efpt.config.json', 'postgres.efpt.config.json'])('writes a file made by Power Tools back byte for byte (%s)', name => {
        const text = fixture(name);
        const parsed = parseEfptConfig(text);
        expect(serializeEfptConfig(parsed.config, parsed.format)).toBe(text);
    });

    it('keeps the byte order mark and the line endings of the file', () => {
        const parsed = parseEfptConfig('﻿{\r\n   "ContextClassName": "A"\r\n}');
        expect(parsed.format).toEqual({ bom: true, eol: '\r\n' });
        expect(serializeEfptConfig({ ContextClassName: 'B' }, parsed.format)).toBe('﻿{\r\n   "ContextClassName": "B"\r\n}');
    });

    it('refuses a file that is not a JSON object', () => {
        expect(() => parseEfptConfig('[1]')).toThrow();
        expect(() => parseEfptConfig('{ nope')).toThrow();
    });

    it('writes the keys in the order of Power Tools (ordinal), the entries of the object list too', () => {
        const text = serializeEfptConfig({ UseNodaTime: false, UseNoObjectFilter: false, Tables: [{ ObjectType: 0, Name: 'A', ExcludedColumns: ['X'] }], ContextClassName: 'C' }, { bom: false, eol: '\n' });
        expect(Object.keys(JSON.parse(text))).toEqual(['ContextClassName', 'Tables', 'UseNoObjectFilter', 'UseNodaTime']);
        expect(text).toContain('"ExcludedColumns": [\n            "X"\n         ],\n         "Name": "A",\n         "ObjectType": 0');
    });

    it('reads the options of the wizard from a file', () => {
        const { config } = parseEfptConfig(fixture('northwind.efpt.config.json'));
        expect(optionsFromConfig(config, defaultOptions('Fallback', 'FallbackContext'))).toEqual({
            contextName: 'NorthwindContext',
            rootNamespace: 'Ef7Playground',
            entitiesPath: 'Models',
            contextPath: '',
            modelNamespace: '',
            contextNamespace: '',
            dataAnnotations: false,
            pluralize: true,
            nullableReferences: true,
            useDatabaseNames: false,
            includeConnectionString: true,
            generate: 'all',
        });
    });

    it('takes the defaults for what the file does not say', () => {
        expect(optionsFromConfig({}, defaultOptions('Shop.Data', 'ShopContext'))).toEqual(defaultOptions('Shop.Data', 'ShopContext'));
        expect(defaultOptions('Shop.Data', 'ShopContext')).toMatchObject({ rootNamespace: 'Shop.Data', contextName: 'ShopContext', entitiesPath: 'Models', dataAnnotations: false, pluralize: true, nullableReferences: true });
    });

    it('reads the objects the file selects, by type', () => {
        const { config } = parseEfptConfig(fixture('northwind.efpt.config.json'));
        const selection = selectionFromConfig(config);
        expect(selection).toContainEqual({ name: '[dbo].[Categories]', type: 'table' });
        expect(selection).toContainEqual({ name: '[dbo].[Invoices]', type: 'view' });
        expect(selection).toContainEqual({ name: '[dbo].[CustOrderHist]', type: 'procedure' });
        expect(selection).toContainEqual({ name: '[dbo].[ISOweek]', type: 'function' });
        expect(selection).toHaveLength(43);
    });

    it('writes the choices of the wizard into the file, keeping what it does not know and the details of objects that stay', () => {
        const before = {
            ...parseEfptConfig(fixture('chinook.efpt.config.json')).config,
            Tables: [{ Name: 'Album', ObjectType: 0, ExcludedColumns: ['Title'] }, { Name: 'Artist', ObjectType: 0 }],
            SomethingNewer: 'kept',
        };
        const after = applyToConfig(before, {
            ...defaultOptions('Shop', 'ShopContext'),
            entitiesPath: 'Data/Entities', contextPath: 'Data', modelNamespace: 'Entities', dataAnnotations: true, pluralize: false,
            useDatabaseNames: true, nullableReferences: false, includeConnectionString: true, generate: 'dbcontext',
        }, [{ name: 'Album', type: 'table' }, { name: 'Invoices', type: 'view' }, { name: 'Track', type: 'table' }], 10);
        expect(after).toMatchObject({
            ContextClassName: 'ShopContext', ProjectRootNamespace: 'Shop', OutputPath: 'Data/Entities', OutputContextPath: 'Data', ModelNamespace: 'Entities',
            ContextNamespace: null, UseFluentApiOnly: false, UseInflector: false, UseDatabaseNames: true, UseNullableReferences: false,
            IncludeConnectionString: true, SelectedToBeGenerated: 1, CodeGenerationMode: 6, SomethingNewer: 'kept', UseSpatial: true,
        });
        expect(after.Tables).toEqual([
            { Name: 'Album', ObjectType: 0, ExcludedColumns: ['Title'] },
            { Name: 'Track', ObjectType: 0 },
            { Name: 'Invoices', ObjectType: 3 },
        ]);
    });

    it('starts a new file with the defaults of Power Tools', () => {
        const config = newEfptConfig();
        expect(config).toMatchObject({ UseFluentApiOnly: true, UseInflector: true, UseNullableReferences: true, UseDateOnlyTimeOnly: true, PreserveCasingWithRegex: true, Tables: [] });
        expect(config).not.toHaveProperty('MinimumProductVersion');
    });

    it('names the EF Core version the code is generated for as Power Tools does', () => {
        expect(codeGenerationMode(8)).toBe(4);
        expect(codeGenerationMode(9)).toBe(5);
        expect(codeGenerationMode(10)).toBe(6);
        expect(codeGenerationMode(11)).toBe(7);
        expect(codeGenerationMode(undefined)).toBe(6);
    });

    it('turns the file into the configuration of the efcpt tool', () => {
        const { config } = parseEfptConfig(fixture('northwind.efpt.config.json'));
        const cli = toCliConfig({ ...config, OutputContextPath: 'Data', ModelNamespace: 'Entities', SelectedToBeGenerated: 2, Tables: [...(config.Tables as object[]), { Name: '[dbo].[Orders]', ObjectType: 0, ExcludedColumns: ['Freight'] }] });
        expect(cli['code-generation']).toMatchObject({
            'refresh-object-lists': false, 'soft-delete-obsolete-files': true, type: 'entities', 'use-data-annotations': false, 'use-inflector': true,
            'use-database-names': false, 'use-nullable-reference-types': true, 'enable-on-configuring': true, 'use-t4': true, 'use-t4-split': false,
            'use-legacy-inflector': false, 'use-many-to-many-entity': false, 'use-database-names-for-routines': true,
        });
        expect(cli['file-layout']).toEqual({ 'output-path': 'Models', 'output-dbcontext-path': 'Data', 'use-schema-folders-preview': false, 'use-schema-namespaces-preview': false, 'split-dbcontext-preview': false });
        expect(cli.names).toEqual({ 'dbcontext-name': 'NorthwindContext', 'root-namespace': 'Ef7Playground', 'model-namespace': 'Entities', 'dbcontext-namespace': null });
        expect(cli['type-mappings']).toMatchObject({ 'use-DateOnly-TimeOnly': true, 'use-HierarchyId': true, 'use-spatial': true, 'use-NodaTime': false });
        expect(cli.replacements).toMatchObject({ 'preserve-casing-with-regex': true, 'uncountable-words': ['Status', 'Data'] });
        expect(cli.tables).toContainEqual({ name: '[dbo].[Categories]' });
        expect(cli.tables).toContainEqual({ name: '[dbo].[Orders]', excludedColumns: ['Freight'] });
        expect(cli.views).toContainEqual({ name: '[dbo].[Invoices]' });
        expect(cli['stored-procedures']).toContainEqual({ name: '[dbo].[CustOrderHist]' });
        expect(cli.functions).toContainEqual({ name: '[dbo].[ISOweek]' });
    });

    it('uses forward slashes in the folders for efcpt', () => {
        expect(toCliConfig({ OutputPath: 'Data\\Models', OutputContextPath: 'Data\\Context' })['file-layout']).toMatchObject({ 'output-path': 'Data/Models', 'output-dbcontext-path': 'Data/Context' });
    });

    it('names the options efcpt does not apply', () => {
        expect(unsupportedOptions(parseEfptConfig(fixture('chinook.efpt.config.json')).config)).toEqual(['UseNoDefaultConstructor']);
        expect(unsupportedOptions({ UseHandleBars: true, FilterSchemas: true, UseNoObjectFilter: true, UseAsyncStoredProcedureCalls: false })).toEqual(['UseHandleBars', 'FilterSchemas', 'UseNoObjectFilter', 'UseAsyncStoredProcedureCalls']);
        expect(unsupportedOptions(newEfptConfig())).toEqual([]);
    });

    it('finds the configurations of a project: efpt.config.json first, then the named ones', () => {
        expect(configFileNames(['Program.cs', 'efpt.sales.config.json', 'efpt.config.json', 'efpt.config.json.user', 'efcpt-config.json'])).toEqual(['efpt.config.json', 'efpt.sales.config.json']);
        expect(configFileNames(['EFPT.CONFIG.JSON'])).toEqual(['EFPT.CONFIG.JSON']);
    });
});

describe('the efcpt tool', () => {
    it('runs with the connection, the provider, the configuration and the project folder, without its readme', () => {
        expect(efcptArgs('Data Source=shop.db', 'sqlite', '/tmp/x/efcpt-config.json', '/src/Shop')).toEqual(
            ['Data Source=shop.db', 'sqlite', '--input', '/tmp/x/efcpt-config.json', '--output', '/src/Shop', '--no-readme']);
        expect(efcptArgs('Server=.', 'sqlserver', 'c', 'o')[1]).toBe('mssql');
        expect(efcptArgs('Host=x', 'postgres', 'c', 'o')[1]).toBe('postgres');
    });

    it('lists the database objects with a configuration that generates none of them', () => {
        const config = schemaListConfig();
        expect(config.tables).toEqual([{ exclusionWildcard: '*' }]);
        expect(config.views).toEqual([{ exclusionWildcard: '*' }]);
        expect(config['stored-procedures']).toEqual([{ exclusionWildcard: '*' }]);
        expect(config.functions).toEqual([{ exclusionWildcard: '*' }]);
        expect(config['code-generation']).toMatchObject({ 'refresh-object-lists': true, 'soft-delete-obsolete-files': false });
    });

    it('reads the objects efcpt wrote into that configuration', () => {
        // As efcpt 10.1 rewrites it (a byte order mark, then the lists with the wildcard first)
        const written = '﻿' + JSON.stringify({
            tables: [{ exclusionWildcard: '*' }, { name: 'AuditLog' }, { name: 'Customers' }],
            views: [{ exclusionWildcard: '*' }, { name: 'BigOrders' }],
            'stored-procedures': [{ exclusionWildcard: '*' }, { name: '[dbo].[CustOrderHist]' }],
            functions: [{ exclusionWildcard: '*' }, { name: '[dbo].[ISOweek]' }],
        });
        expect(parseSchemaObjects(written)).toEqual([
            { name: 'AuditLog', type: 'table' },
            { name: 'Customers', type: 'table' },
            { name: 'BigOrders', type: 'view' },
            { name: '[dbo].[CustOrderHist]', type: 'procedure' },
            { name: '[dbo].[ISOweek]', type: 'function' },
        ]);
        expect(parseSchemaObjects('﻿{"tables":[{"exclusionWildcard":"*"}]}')).toEqual([]);
        expect(() => parseSchemaObjects('')).toThrow();
    });

    it('takes the major of the project\'s EF Core, else of its framework, at most the newest efcpt', () => {
        expect(efcptMajor(9, 10, [8, 9, 10])).toBe(9);
        expect(efcptMajor(undefined, 8, [8, 9, 10])).toBe(8);
        expect(efcptMajor(11, 11, [8, 9, 10])).toBe(10);
        expect(efcptMajor(undefined, undefined, [8, 9, 10])).toBe(10);
        expect(efcptMajor(undefined, undefined, [])).toBeUndefined();
    });
});

describe('the wizard', () => {
    it('suggests the DbContext name from the database', () => {
        expect(suggestContextName('Data Source=/data/shop-orders.db', 'sqlite')).toBe('ShopOrdersContext');
        expect(suggestContextName('Data Source=C:\\data\\Shop.sqlite;Cache=Shared', 'sqlite')).toBe('ShopContext');
        expect(suggestContextName('Server=.;Initial Catalog=Northwind;Trusted_Connection=True', 'sqlserver')).toBe('NorthwindContext');
        expect(suggestContextName('server=.;database=my_db', 'sqlserver')).toBe('MyDbContext');
        expect(suggestContextName('Host=localhost;Database=2024sales;Username=x', 'postgres')).toBe('_2024salesContext');
        expect(suggestContextName('Host=localhost', 'postgres')).toBe('DatabaseContext');
    });

    it('makes the connection string of a SQLite file', () => {
        expect(sqliteConnectionString('/data/shop.db')).toBe('Data Source=/data/shop.db');
    });

    it('checks the names, namespaces and folders', () => {
        const ok = defaultOptions('Shop.Data', 'ShopContext');
        expect(optionsProblems(ok)).toEqual({});
        expect(optionsProblems({ ...ok, contextName: '1Context', rootNamespace: 'Shop..Data', modelNamespace: 'Entities.', contextNamespace: 'Data.Context', entitiesPath: '../Models', contextPath: '/abs' })).toEqual({
            contextName: 'identifier', rootNamespace: 'namespace', modelNamespace: 'namespace', entitiesPath: 'path', contextPath: 'path',
        });
        expect(optionsProblems({ ...ok, entitiesPath: 'C:\\Models' })).toEqual({ entitiesPath: 'path' });
        expect(optionsProblems({ ...ok, entitiesPath: 'Data\\Entities', contextPath: 'Data/Context' })).toEqual({});
        expect(optionsProblems({ ...ok, entitiesPath: '' })).toEqual({ entitiesPath: 'path' });
        // Checked as they are written (trimmed): a leading space must not hide the root or the ..
        expect(optionsProblems({ ...ok, entitiesPath: ' ../Models', contextPath: ' /abs' })).toEqual({ entitiesPath: 'path', contextPath: 'path' });
        expect(optionsProblems({ ...ok, entitiesPath: '.. /Models' })).toEqual({ entitiesPath: 'path' });
    });
});
