#!/usr/bin/env node
// Writes a big generated solution for the "Big solutions" measurements (docs/solution-explorer.md, "Large solutions"):
// PROJECTS SDK-style class libraries (default 500) in nested solution folders (an area folder with Core and Features below it),
// FILES files each (default 40: the project file, .cs files in folders two levels deep, a few .json/.md/.txt), project references
// to earlier projects, and three packages from a local folder feed next to the solution (NuGet.Config clears every other source,
// so restore and the NuGet manager need no network). Both a .sln and a .slnx list the same projects.
//
//   node scripts/big-solution/generate.mjs [--out /var/tmp/shinobi-big-solution] [--projects 500] [--files 40] [--only sln|slnx] [--framework net11.0]
//
// The output goes under /var/tmp by default (on disk; /tmp is a tmpfs in RAM on the machines we measure on). An existing output
// folder is refused, so a run never mixes two generations. Everything is deterministic (GUIDs are derived from the names).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
    const at = argv.indexOf(`--${name}`);
    return at >= 0 ? argv[at + 1] : fallback;
};
const out = arg('out', '/var/tmp/shinobi-big-solution');
const projectCount = Number(arg('projects', 500));
const filesPerProject = Number(arg('files', 40));
const only = arg('only', undefined);
// The SDK's own framework by default: its targeting packs come with it (no download; the feed is local only)
const framework = arg('framework', undefined) ?? `net${execFileSync('dotnet', ['--version'], { cwd: '/', encoding: 'utf8' }).trim().split('.')[0]}.0`;
const AREA_SIZE = 25;
const CORE_SIZE = 10;

if (!(projectCount > 0) || !(filesPerProject >= 8)) {
    console.error('--projects must be > 0 and --files >= 8');
    process.exit(2);
}
if (existsSync(out)) {
    console.error(`${out} exists: delete it first or pass another --out`);
    process.exit(2);
}

/** A GUID derived from a name (upper case, as Visual Studio writes them into a .sln) */
const guid = name => {
    const h = createHash('sha1').update(name).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`.toUpperCase();
};
const write = (path, text) => {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, text);
};

// ---- the local feed: three tiny packages (a nuspec and an empty lib folder marker), one with two versions for the Updates tab ----
const PACKAGES = [
    { id: 'Big.Logging', versions: ['1.0.0'], every: 5 },
    { id: 'Big.Json', versions: ['2.1.0', '2.2.0'], every: 7 },
    { id: 'Big.Utilities', versions: ['1.0.0'], every: 11 },
];

/** A zip file (deflate) of the given entries: what a .nupkg is */
function zip(entries) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const [name, text] of entries) {
        const data = Buffer.from(text);
        const packed = deflateRawSync(data);
        const nameBytes = Buffer.from(name);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(8, 8);
        local.writeUInt32LE(0, 10);
        local.writeUInt32LE(crc32(data), 14);
        local.writeUInt32LE(packed.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        local.writeUInt16LE(0, 28);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0, 8);
        central.writeUInt16LE(8, 10);
        central.writeUInt32LE(0, 12);
        central.writeUInt32LE(crc32(data), 16);
        central.writeUInt32LE(packed.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(nameBytes.length, 28);
        central.writeUInt32LE(offset, 42);
        locals.push(local, nameBytes, packed);
        centrals.push(central, nameBytes);
        offset += local.length + nameBytes.length + packed.length;
    }
    const centralSize = centrals.reduce((n, b) => n + b.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, ...centrals, end]);
}

const feed = join(out, 'feed');
mkdirSync(feed, { recursive: true });
for (const { id, versions } of PACKAGES) {
    for (const version of versions) {
        const nuspec = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd">
  <metadata>
    <id>${id}</id>
    <version>${version}</version>
    <authors>Generated</authors>
    <description>${id}: a generated package for the big-solution measurements</description>
    <dependencies><group targetFramework=".NETStandard2.0" /></dependencies>
  </metadata>
</package>
`;
        writeFileSync(join(feed, `${id}.${version}.nupkg`), zip([
            [`${id}.nuspec`, nuspec],
            ['lib/netstandard2.0/_._', ''],
            ['[Content_Types].xml', '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="nuspec" ContentType="application/octet" /><Default Extension="_" ContentType="application/octet" /></Types>'],
        ]));
    }
}
write(join(out, 'NuGet.Config'), `<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources>
    <clear />
    <add key="big-local" value="feed" />
  </packageSources>
</configuration>
`);

// ---- the projects ----
const pad = (n, width) => String(n).padStart(width, '0');
const projects = [];
for (let i = 0; i < projectCount; i++) {
    const area = `Area${pad(Math.floor(i / AREA_SIZE) + 1, 2)}`;
    const group = i % AREA_SIZE < CORE_SIZE ? 'Core' : 'Features';
    const name = `${area}.Lib${pad(i + 1, 4)}`;
    projects.push({ index: i, area, group, name, dir: join(out, 'src', area, name), file: join(out, 'src', area, name, `${name}.csproj`) });
}

/** References to earlier projects only (no cycles): the one before in the same area (two of three), and every 25th project the first one */
const referencesOf = p => {
    const refs = [];
    if (p.index > 0 && p.index % AREA_SIZE !== 0 && p.index % 3 !== 0) refs.push(projects[p.index - 1]);
    if (p.index > 0 && p.index % AREA_SIZE === 0) refs.push(projects[0]);
    return refs;
};
const packagesOf = p => PACKAGES.filter(pkg => (p.index + 1) % pkg.every === 0).map(pkg => ({ id: pkg.id, version: pkg.versions[0] }));

let fileCount = 0;
for (const p of projects) {
    const refs = referencesOf(p);
    const packages = packagesOf(p);
    const ns = p.name;
    write(p.file, `<Project Sdk="Microsoft.NET.Sdk">

  <PropertyGroup>
    <TargetFramework>${framework}</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
${refs.length ? `
  <ItemGroup>
${refs.map(r => `    <ProjectReference Include="${relative(p.dir, r.file).replace(/\//g, '\\')}" />`).join('\n')}
  </ItemGroup>
` : ''}${packages.length ? `
  <ItemGroup>
${packages.map(pkg => `    <PackageReference Include="${pkg.id}" Version="${pkg.version}" />`).join('\n')}
  </ItemGroup>
` : ''}
</Project>
`);
    fileCount++;
    // The other files: the fixed ones, then .cs files spread over Models, Services and Internal/Helpers until the count is reached
    const fixed = [
        ['Module.cs', `namespace ${ns};\n\npublic static class Module\n{\n    public const string Name = "${p.name}";\n${refs.map((r, k) => `    public static string Dependency${k} => ${r.name}.Module.Name;\n`).join('')}}\n`],
        ['Constants.cs', `namespace ${ns};\n\ninternal static class Constants\n{\n    public const int Index = ${p.index};\n}\n`],
        ['appsettings.json', `{\n  "Name": "${p.name}"\n}\n`],
        ['data.json', `{ "items": [1, 2, 3] }\n`],
        ['README.md', `# ${p.name}\n\nGenerated for the big-solution measurements.\n`],
        ['notes.txt', `${p.name}\n`],
    ];
    const csCount = filesPerProject - 1 - fixed.length;
    const folders = ['Models', 'Services', 'Internal/Helpers'];
    for (const [path, text] of fixed) {
        write(join(p.dir, path), text);
        fileCount++;
    }
    for (let k = 0; k < csCount; k++) {
        const folder = folders[k % folders.length];
        const typeName = `${folder.split('/').pop().replace(/s$/, '')}${pad(k + 1, 2)}`;
        const typeNs = `${ns}.${folder.replace('/', '.')}`;
        write(join(p.dir, folder, `${typeName}.cs`), `namespace ${typeNs};\n\npublic sealed class ${typeName}\n{\n    public int Id { get; init; }\n\n    public string Describe() => $"${typeName} {Id} in {${ns}.Module.Name}";\n}\n`);
        fileCount++;
    }
}

// ---- the solution files ----
const areas = [...new Set(projects.map(p => p.area))];
const rel = p => relative(out, p.file);
if (only !== 'slnx') {
    const CS = '{9A19103F-16F7-4668-BE54-9A1E7A4F7556}';
    const FOLDER = '{2150E333-8FDC-42A3-9474-1A3956D46DE8}';
    const lines = ['', 'Microsoft Visual Studio Solution File, Format Version 12.00', '# Visual Studio Version 17', 'VisualStudioVersion = 17.0.31903.59', 'MinimumVisualStudioVersion = 10.0.40219.1'];
    const nested = [];
    for (const area of areas) {
        lines.push(`Project("${FOLDER}") = "${area}", "${area}", "{${guid(`folder:${area}`)}}"`, 'EndProject');
        for (const group of ['Core', 'Features']) {
            if (!projects.some(p => p.area === area && p.group === group)) continue;
            lines.push(`Project("${FOLDER}") = "${group}", "${group}", "{${guid(`folder:${area}/${group}`)}}"`, 'EndProject');
            nested.push(`\t\t{${guid(`folder:${area}/${group}`)}} = {${guid(`folder:${area}`)}}`);
        }
    }
    for (const p of projects) {
        lines.push(`Project("${CS}") = "${p.name}", "${rel(p).replace(/\//g, '\\')}", "{${guid(`project:${p.name}`)}}"`, 'EndProject');
        nested.push(`\t\t{${guid(`project:${p.name}`)}} = {${guid(`folder:${p.area}/${p.group}`)}}`);
    }
    lines.push('Global', '\tGlobalSection(SolutionConfigurationPlatforms) = preSolution', '\t\tDebug|Any CPU = Debug|Any CPU', '\t\tRelease|Any CPU = Release|Any CPU', '\tEndGlobalSection',
        '\tGlobalSection(ProjectConfigurationPlatforms) = postSolution');
    for (const p of projects) {
        const g = guid(`project:${p.name}`);
        for (const c of ['Debug', 'Release']) lines.push(`\t\t{${g}}.${c}|Any CPU.ActiveCfg = ${c}|Any CPU`, `\t\t{${g}}.${c}|Any CPU.Build.0 = ${c}|Any CPU`);
    }
    lines.push('\tEndGlobalSection', '\tGlobalSection(SolutionProperties) = preSolution', '\t\tHideSolutionNode = FALSE', '\tEndGlobalSection',
        '\tGlobalSection(NestedProjects) = preSolution', ...nested, '\tEndGlobalSection', 'EndGlobal', '');
    writeFileSync(join(out, 'BigSolution.sln'), lines.join('\r\n'));
}
if (only !== 'sln') {
    const xml = ['<Solution>'];
    for (const area of areas) {
        xml.push(`  <Folder Name="/${area}/" />`);
        for (const group of ['Core', 'Features']) {
            const inGroup = projects.filter(p => p.area === area && p.group === group);
            if (!inGroup.length) continue;
            xml.push(`  <Folder Name="/${area}/${group}/">`, ...inGroup.map(p => `    <Project Path="${rel(p)}" />`), '  </Folder>');
        }
    }
    xml.push('</Solution>', '');
    writeFileSync(join(out, 'BigSolution.slnx'), xml.join('\n'));
}

console.log(`${out}: ${projects.length} projects, ${fileCount} project files, ${areas.length} areas, feed with ${PACKAGES.length} packages${only ? `, only .${only}` : ', .sln and .slnx'}`);
