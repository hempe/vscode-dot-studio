import { EMPTY_VALUES, EfFormValues, efFormProblems, folderProblem, migrationNameProblem, namespaceProblem, needsMigrations, takesConnection } from '../../../types/commands/efForm';

const values = (over: Partial<EfFormValues> = {}): EfFormValues => ({ ...EMPTY_VALUES, project: '/w/Data/Data.csproj', ...over });

describe('the field rules of the Entity Framework form', () => {
    it('accepts migration names that are class names, nothing else', () => {
        expect(migrationNameProblem('AddOrders_2')).toBeUndefined();
        expect(migrationNameProblem(' AddOrders ')).toBeUndefined();
        for (const bad of ['', '  ', '1Orders', 'Add Orders', 'Add-Orders', 'Add.Orders', 'Ärger;']) {
            expect(migrationNameProblem(bad)).toEqual(bad.trim() ? 'notClassName' : 'empty');
        }
    });

    it('takes a folder inside the project, checked as it is used (trimmed; Windows drops the spaces after ..)', () => {
        expect(folderProblem('CompiledModels', true)).toBeUndefined();
        expect(folderProblem('Data\\Compiled', true)).toBeUndefined();
        expect(folderProblem('', true)).toBe('empty');
        expect(folderProblem('', false)).toBeUndefined();
        for (const outside of ['../Other', '/abs', 'C:\\abs', ' ../Other', ' /abs', '.. /Other']) {
            expect(folderProblem(outside, false)).toBe('outside');
        }
    });

    it('takes a namespace of names separated by dots, or nothing', () => {
        expect(namespaceProblem('')).toBeUndefined();
        expect(namespaceProblem('Shop.Data.Migrations')).toBeUndefined();
        expect(namespaceProblem('Shop..Data')).toBe('notNamespace');
        expect(namespaceProblem('Shop Data')).toBe('notNamespace');
    });

    it('checks the fields the command uses, per tool', () => {
        expect(efFormProblems('addMigration', values())).toEqual({ name: 'empty' });
        expect(efFormProblems('addMigration', values({ name: 'A', outputDir: '../x', namespace: '1a' }))).toEqual({ outputDir: 'outside', namespace: 'notNamespace' });
        // EF6 has no output folder: the migrations configuration says where
        expect(efFormProblems('addMigration', values({ tool: 'ef6', name: 'A', outputDir: '../x', connectionProvider: 'p' }))).toEqual({});
        expect(efFormProblems('optimizeDbContext', values())).toEqual({ outputDir: 'empty' });
        expect(efFormProblems('bundleMigrations', values())).toEqual({ output: 'empty' });
        expect(efFormProblems('enableMigrations', values({ tool: 'ef6', migrationsDir: '/abs' }))).toEqual({ migrationsDir: 'outside' });
        expect(efFormProblems('listMigrations', values({ tool: 'ef6', connection: 'Server=.' }))).toEqual({ connectionProvider: 'empty' });
        expect(efFormProblems('listMigrations', values({ project: '' }))).toEqual({ project: 'noProject' });
    });

    it('a connection string: dotnet ef only for database update and migrations list; ef6 for all but the script', () => {
        expect(['updateDatabase', 'listMigrations', 'addMigration', 'dropDatabase'].map(c => takesConnection(c as never, 'core'))).toEqual([true, true, false, false]);
        expect(['updateDatabase', 'listMigrations', 'addMigration', 'enableMigrations', 'generateScript'].map(c => takesConnection(c as never, 'ef6'))).toEqual([true, true, true, true, false]);
        expect(needsMigrations('updateDatabase') && needsMigrations('generateScript') && !needsMigrations('addMigration')).toBe(true);
    });
});
