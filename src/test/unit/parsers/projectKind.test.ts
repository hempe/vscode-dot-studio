import { blazorWebAssemblyKind, isExecutableProject, isWebProject, usesEntityFramework, usesEntityFramework6 } from '../../../parsers/projectKind';

const project = (sdk: string, body = '') =>
    `<Project Sdk="${sdk}"><PropertyGroup><TargetFramework>net10.0</TargetFramework>${body}</PropertyGroup></Project>`;

describe('isExecutableProject', () => {
    it('class libraries are not executable', () => {
        expect(isExecutableProject(project('Microsoft.NET.Sdk'))).toBe(false);
        expect(isExecutableProject(project('Microsoft.NET.Sdk', '<OutputType>Library</OutputType>'))).toBe(false);
        expect(isExecutableProject(project('Microsoft.NET.Sdk.Razor'))).toBe(false);
    });

    it('console and desktop apps are executable', () => {
        expect(isExecutableProject(project('Microsoft.NET.Sdk', '<OutputType>Exe</OutputType>'))).toBe(true);
        expect(isExecutableProject(project('Microsoft.NET.Sdk', '<OutputType>winexe</OutputType>'))).toBe(true);
    });

    it('web, worker and Aspire host SDKs are executable without an OutputType', () => {
        expect(isExecutableProject(project('Microsoft.NET.Sdk.Web'))).toBe(true);
        expect(isExecutableProject(project('Microsoft.NET.Sdk.Worker'))).toBe(true);
        expect(isExecutableProject(project('Aspire.AppHost.Sdk/9.0.0'))).toBe(true);
        expect(isExecutableProject('<Project><Sdk Name="Microsoft.NET.Sdk.Web" /><PropertyGroup /></Project>')).toBe(true);
    });

    it('a standalone Blazor WebAssembly app is executable (its SDK builds an Exe)', () => {
        expect(isExecutableProject(project('Microsoft.NET.Sdk.BlazorWebAssembly'))).toBe(true);
    });

    it('the client of a Blazor Web App is not: its server starts it', () => {
        expect(isExecutableProject(project('Microsoft.NET.Sdk.BlazorWebAssembly', '<StaticWebAssetProjectMode>Default</StaticWebAssetProjectMode>'))).toBe(false);
    });

    it('an explicit Library OutputType wins over the SDK', () => {
        expect(isExecutableProject(project('Microsoft.NET.Sdk.Web', '<OutputType>Library</OutputType>'))).toBe(false);
    });

    it('test projects are not executable, even when the test SDK makes them an Exe', () => {
        expect(isExecutableProject(project('Microsoft.NET.Sdk', '<IsTestProject>true</IsTestProject><OutputType>Exe</OutputType>'))).toBe(false);
        expect(isExecutableProject(
            '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.12.0" /></ItemGroup></Project>'
        )).toBe(false);
        expect(isExecutableProject(project('MSTest.Sdk/3.6.4', '<OutputType>Exe</OutputType>'))).toBe(false);
    });
});

describe('isWebProject', () => {
    it('is true for the web SDK only', () => {
        expect(isWebProject(project('Microsoft.NET.Sdk.Web'))).toBe(true);
        expect(isWebProject('<Project><Sdk Name="Microsoft.NET.Sdk.Web/10.0.100" /></Project>')).toBe(true);
        expect(isWebProject(project('Microsoft.NET.Sdk.Worker'))).toBe(false);
        expect(isWebProject(project('Microsoft.NET.Sdk', '<OutputType>Exe</OutputType>'))).toBe(false);
    });
});

describe('blazorWebAssemblyKind', () => {
    const server = '<ItemGroup><PackageReference Include="Microsoft.AspNetCore.Components.WebAssembly.Server" Version="10.0.14" /></ItemGroup>';
    it('is standalone for the Blazor WebAssembly SDK', () => {
        expect(blazorWebAssemblyKind(project('Microsoft.NET.Sdk.BlazorWebAssembly'))).toBe('standalone');
        expect(blazorWebAssemblyKind('<Project><Sdk Name="Microsoft.NET.Sdk.BlazorWebAssembly" /></Project>')).toBe('standalone');
    });

    it('is hosted for a web project that serves a WebAssembly client (a Blazor Web App\'s server, an ASP.NET Core hosted app)', () => {
        expect(blazorWebAssemblyKind(`<Project Sdk="Microsoft.NET.Sdk.Web">${server}</Project>`)).toBe('hosted');
    });

    it('is client for the WebAssembly project of a Blazor Web App (StaticWebAssetProjectMode Default)', () => {
        expect(blazorWebAssemblyKind(project('Microsoft.NET.Sdk.BlazorWebAssembly', '<NoDefaultLaunchSettingsFile>true</NoDefaultLaunchSettingsFile><StaticWebAssetProjectMode>Default</StaticWebAssetProjectMode>'))).toBe('client');
    });

    it('is undefined for other projects, a commented-out reference and a client library', () => {
        expect(blazorWebAssemblyKind(project('Microsoft.NET.Sdk.Web'))).toBeUndefined();
        expect(blazorWebAssemblyKind(project('Microsoft.NET.Sdk'))).toBeUndefined();
        expect(blazorWebAssemblyKind(`<Project Sdk="Microsoft.NET.Sdk.Web"><!-- ${server} --></Project>`)).toBeUndefined();
        expect(blazorWebAssemblyKind(project('Microsoft.NET.Sdk.BlazorWebAssembly', '<OutputType>Library</OutputType>'))).toBeUndefined();
        expect(blazorWebAssemblyKind(`<Project Sdk="Microsoft.NET.Sdk">${server}</Project>`)).toBeUndefined();
    });
});

describe('usesEntityFramework', () => {
    it('recognizes Entity Framework Core packages of any provider, also from a props file', () => {
        expect(usesEntityFramework('<Project><ItemGroup><PackageReference Include="Microsoft.EntityFrameworkCore" Version="9.0.0" /></ItemGroup></Project>')).toBe(true);
        expect(usesEntityFramework('<PackageReference Include="Microsoft.EntityFrameworkCore.SqlServer" />')).toBe(true);
        expect(usesEntityFramework("<PackageReference Update='microsoft.entityframeworkcore.design' />")).toBe(true);
    });

    it('is false for other packages, look-alikes and projects that only mention it', () => {
        expect(usesEntityFramework('<PackageReference Include="EntityFramework" Version="6.4.4" />')).toBe(false);
        expect(usesEntityFramework('<PackageReference Include="Microsoft.EntityFrameworkCoreX" />')).toBe(false);
        expect(usesEntityFramework('<!-- Microsoft.EntityFrameworkCore -->')).toBe(false);
    });
});

describe('usesEntityFramework6', () => {
    it('recognizes the EntityFramework package (EF6), also with Update and single quotes', () => {
        expect(usesEntityFramework6('<PackageReference Include="EntityFramework" Version="6.5.1" />')).toBe(true);
        expect(usesEntityFramework6("<PackageReference Update='entityframework' />")).toBe(true);
    });

    it('is false for EF Core, EF6 providers alone, look-alikes and comments', () => {
        expect(usesEntityFramework6('<PackageReference Include="Microsoft.EntityFrameworkCore" />')).toBe(false);
        expect(usesEntityFramework6('<PackageReference Include="Microsoft.EntityFramework.SqlServer" />')).toBe(false);
        expect(usesEntityFramework6('<PackageReference Include="EntityFramework.Extended" />')).toBe(false);
        expect(usesEntityFramework6('<!-- <PackageReference Include="EntityFramework" /> -->')).toBe(false);
    });
});

describe('XML comments in the project file (their #35)', () => {
    const commented = '<!-- <Project Sdk="Microsoft.NET.Sdk.Web"> -->\n<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <!-- <OutputType>Exe</OutputType> -->\n  </PropertyGroup>\n  <!-- <PackageReference Include="Microsoft.EntityFrameworkCore" /> -->\n</Project>';

    it('a commented-out web SDK does not make it a web project', () => {
        expect(isWebProject(commented)).toBe(false);
    });

    it('a commented-out OutputType does not make it executable', () => {
        expect(isExecutableProject(commented)).toBe(false);
    });

    it('a commented-out package reference does not count', () => {
        expect(usesEntityFramework(commented)).toBe(false);
    });
});
