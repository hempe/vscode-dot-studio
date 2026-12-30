import { describe, expect, it, vi } from "vitest";
import { queryProperties, propertyArgs } from './msbuildProperties';

describe('queryProperties', () => {
    it('asks for the tags with the configuration and the framework', () => {
        expect(propertyArgs('/p/App.csproj', { tags: ['Nullable', 'Version'], configuration: 'Release', framework: 'net8.0' }))
            .toEqual(['msbuild', '/p/App.csproj', '-nologo', '-getProperty:Nullable,Version', '-p:Configuration=Release', '-p:TargetFramework=net8.0', '-nodeReuse:false']);
    });

    it('always asks for at least two properties so MSBuild answers in JSON', () => {
        expect(propertyArgs('/p/App.csproj', { tags: ['A'] })).toContain('-getProperty:A,MSBuildProjectName');
    });

    it('returns the values, empty ones included', async () => {
        const run = vi.fn().mockResolvedValue('{\n  "Properties": {\n    "Nullable": "enable",\n    "Version": ""\n  }\n}\n');
        expect(await queryProperties('/p/App.csproj', { tags: ['Nullable', 'Version'] }, run)).toEqual({ Nullable: 'enable', Version: '' });
    });

    it('returns undefined when MSBuild fails or prints no JSON', async () => {
        expect(await queryProperties('/p/App.csproj', { tags: ['Nullable'] }, vi.fn().mockRejectedValue(new Error('no sdk')))).toBeUndefined();
        expect(await queryProperties('/p/App.csproj', { tags: ['Nullable'] }, vi.fn().mockResolvedValue('error MSB1009'))).toBeUndefined();
    });
});
