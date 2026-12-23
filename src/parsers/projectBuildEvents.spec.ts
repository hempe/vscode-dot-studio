import { readBuildEvent, setBuildEvent } from './projectBuildEvents';

const project = (body: string) => `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n${body}</Project>\n`;
const none = project('');

const postTarget = `
  <Target Name="PostBuild" AfterTargets="PostBuildEvent">
    <Exec Command="echo shinobi-post-build" />
  </Target>
`;
const preTarget = `
  <Target Name="PreBuild" BeforeTargets="PreBuildEvent">
    <Exec Command="echo before" />
  </Target>
`;

describe('readBuildEvent', () => {
    it('reads none when the project has no build events', () => {
        expect(readBuildEvent(none, 'pre')).toEqual({ command: '', form: 'none' });
        expect(readBuildEvent(none, 'post')).toEqual({ command: '', form: 'none' });
    });

    it("reads Visual Studio's PreBuild and PostBuild targets", () => {
        const text = project(preTarget + postTarget);
        expect(readBuildEvent(text, 'pre')).toEqual({ command: 'echo before', form: 'target', line: 6 });
        expect(readBuildEvent(text, 'post')).toEqual({ command: 'echo shinobi-post-build', form: 'target', line: 10 });
    });

    it('decodes the line breaks and entities Visual Studio writes into Command', () => {
        const text = project(`  <Target Name="PostBuild" AfterTargets="PostBuildEvent">\n    <Exec Command="echo a &amp;&amp; echo &quot;b&quot;&#xD;&#xA;copy &quot;$(TargetPath)&quot; &gt; out.txt" />\n  </Target>\n`);
        expect(readBuildEvent(text, 'post').command).toBe('echo a && echo "b"\ncopy "$(TargetPath)" > out.txt');
    });

    it('reads a hand-written target: other Exec attributes, single quotes, a comment, an open-close Exec', () => {
        const text = project(`  <Target AfterTargets='PostBuildEvent' Name='PostBuild'>\n    <!-- copy the output -->\n    <Exec Command='echo hi' WorkingDirectory="$(OutDir)"></Exec>\n  </Target>\n`);
        expect(readBuildEvent(text, 'post')).toEqual({ command: 'echo hi', form: 'target', line: 5 });
    });

    it('ignores a target in a comment', () => {
        const text = project(`  <!-- <Target Name="PostBuild" AfterTargets="PostBuildEvent"><Exec Command="x" /></Target> -->\n`);
        expect(readBuildEvent(text, 'post')).toEqual({ command: '', form: 'none' });
    });

    it('reads the older PreBuildEvent and PostBuildEvent properties, also over several lines', () => {
        const text = project(`  <PropertyGroup>\n    <PreBuildEvent>echo one</PreBuildEvent>\n    <PostBuildEvent>copy a b\r\ncopy c &amp; d</PostBuildEvent>\n  </PropertyGroup>\n`);
        expect(readBuildEvent(text, 'pre')).toEqual({ command: 'echo one', form: 'property', line: 6 });
        expect(readBuildEvent(text, 'post')).toEqual({ command: 'copy a b\ncopy c & d', form: 'property', line: 7 });
    });

    it('a target next to an empty property (what Visual Studio leaves after converting) is the target', () => {
        const text = project(`  <PropertyGroup>\n    <PostBuildEvent />\n  </PropertyGroup>\n${postTarget}`);
        expect(readBuildEvent(text, 'post')).toEqual({ command: 'echo shinobi-post-build', form: 'target', line: 9 });
    });

    it('a target and a property with commands are read only (both run)', () => {
        const text = project(`  <PropertyGroup>\n    <PostBuildEvent>echo old</PostBuildEvent>\n  </PropertyGroup>\n${postTarget}`);
        expect(readBuildEvent(text, 'post')).toMatchObject({ command: 'echo shinobi-post-build', form: 'target', readOnly: 'both' });
    });

    it('a conditioned target, Exec or property is read only with its condition', () => {
        const target = project(`  <Target Name="PostBuild" AfterTargets="PostBuildEvent" Condition="'$(OS)' == 'Windows_NT'">\n    <Exec Command="echo win" />\n  </Target>\n`);
        expect(readBuildEvent(target, 'post')).toEqual({ command: 'echo win', form: 'target', line: 5, readOnly: 'conditioned', conditions: ["'$(OS)' == 'Windows_NT'"] });
        const exec = project(`  <Target Name="PostBuild" AfterTargets="PostBuildEvent">\n    <Exec Command="echo dbg" Condition="'$(Configuration)' == 'Debug'" />\n  </Target>\n`);
        expect(readBuildEvent(exec, 'post')).toMatchObject({ command: 'echo dbg', readOnly: 'conditioned', conditions: ["'$(Configuration)' == 'Debug'"] });
        const property = project(`  <PropertyGroup Condition="'$(Configuration)' == 'Release'">\n    <PreBuildEvent>echo rel</PreBuildEvent>\n  </PropertyGroup>\n`);
        expect(readBuildEvent(property, 'pre')).toMatchObject({ command: 'echo rel', form: 'property', line: 6, readOnly: 'conditioned', conditions: ["'$(Configuration)' == 'Release'"] });
    });

    it('a target that does more than one Exec, or other hooks, is read only', () => {
        const two = project(`  <Target Name="PostBuild" AfterTargets="PostBuildEvent">\n    <Exec Command="echo a" />\n    <Exec Command="echo b" />\n  </Target>\n`);
        expect(readBuildEvent(two, 'post')).toMatchObject({ form: 'target', readOnly: 'complex', line: 5 });
        const copy = project(`  <Target Name="PostBuild" AfterTargets="PostBuildEvent">\n    <Copy SourceFiles="a" DestinationFolder="b" />\n  </Target>\n`);
        expect(readBuildEvent(copy, 'post')).toMatchObject({ form: 'target', readOnly: 'complex' });
        const otherHook = project(`  <Target Name="PostBuild" AfterTargets="Build">\n    <Exec Command="echo a" />\n  </Target>\n`);
        expect(readBuildEvent(otherHook, 'post')).toMatchObject({ form: 'target', readOnly: 'complex' });
    });
});

describe('setBuildEvent', () => {
    it("adds Visual Studio's target before </Project>", () => {
        const result = setBuildEvent(none, 'post', 'echo shinobi-post-build');
        expect(result.outcome).toBe('inserted');
        expect(result.text).toBe(project(postTarget));
        expect(readBuildEvent(result.text, 'post')).toEqual({ command: 'echo shinobi-post-build', form: 'target', line: 6 });
    });

    it('writes several lines into one Exec with &#xD;&#xA; and escapes quotes, & and <>', () => {
        const result = setBuildEvent(none, 'pre', 'echo "a" && echo b\ncopy x > y');
        expect(result.text).toContain('  <Target Name="PreBuild" BeforeTargets="PreBuildEvent">\n    <Exec Command="echo &quot;a&quot; &amp;&amp; echo b&#xD;&#xA;copy x &gt; y" />\n  </Target>\n');
        expect(readBuildEvent(result.text, 'pre').command).toBe('echo "a" && echo b\ncopy x > y');
    });

    it('keeps CRLF files CRLF', () => {
        const crlf = none.replace(/\n/g, '\r\n');
        const result = setBuildEvent(crlf, 'post', 'echo x');
        expect(/[^\r]\n/.test(result.text)).toBe(false);
        expect(result.text).toContain('<Exec Command="echo x" />\r\n');
    });

    it('indents the Exec one level of the file deeper: a tab-indented file gets tabs, not two spaces after a tab', () => {
        const tabs = none.replace(/^ {4}/mg, '\t\t').replace(/^ {2}/mg, '\t');
        const result = setBuildEvent(tabs, 'pre', 'echo x');
        expect(result.text).toContain('\n\t<Target Name="PreBuild" BeforeTargets="PreBuildEvent">\n\t\t<Exec Command="echo x" />\n\t</Target>\n');
        const four = none.replace(/^ {4}/mg, '        ').replace(/^ {2}(?=<)/mg, '    ');
        expect(setBuildEvent(four, 'pre', 'echo x').text).toContain('\n    <Target Name="PreBuild" BeforeTargets="PreBuildEvent">\n        <Exec Command="echo x" />\n    </Target>\n');
    });

    it('changes only the Command of an existing target', () => {
        const text = project(`  <Target AfterTargets='PostBuildEvent' Name='PostBuild'>\n    <Exec Command='echo hi' WorkingDirectory="$(OutDir)" />\n  </Target>\n`);
        const result = setBuildEvent(text, 'post', "echo 'bye'");
        expect(result.outcome).toBe('updated');
        expect(result.text).toBe(text.replace("Command='echo hi'", "Command='echo &apos;bye&apos;'"));
    });

    it('the same command changes nothing', () => {
        const text = project(postTarget);
        expect(setBuildEvent(text, 'post', 'echo shinobi-post-build')).toMatchObject({ outcome: 'unchanged', text });
        expect(setBuildEvent(none, 'post', '')).toMatchObject({ outcome: 'unchanged', text: none });
    });

    it('an empty command removes the target, and adding then removing gives the file back', () => {
        expect(setBuildEvent(project(postTarget), 'post', '  ')).toMatchObject({ outcome: 'removed', text: none });
        const plain = '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n';
        const added = setBuildEvent(plain, 'post', 'echo x').text;
        expect(added).toContain('</PropertyGroup>\n\n  <Target Name="PostBuild"');
        expect(setBuildEvent(added, 'post', '').text).toBe(plain);
        const both = setBuildEvent(setBuildEvent(none, 'pre', 'echo a').text, 'post', 'echo b').text;
        expect(setBuildEvent(setBuildEvent(both, 'post', '').text, 'pre', '').text).toBe(none);
    });

    it('keeps a project that uses the properties on the properties', () => {
        const text = project(`  <PropertyGroup>\n    <PostBuildEvent>copy a b</PostBuildEvent>\n  </PropertyGroup>\n`);
        const result = setBuildEvent(text, 'post', 'copy a c\ncopy d e');
        expect(result.outcome).toBe('updated');
        expect(result.text).toBe(text.replace('copy a b', 'copy a c\ncopy d e'));
        const multi = setBuildEvent(result.text, 'post', 'echo one & two');
        expect(multi.text).toBe(text.replace('copy a b', 'echo one &amp; two'));
    });

    it('an empty command removes the property (several lines too) and the group it emptied', () => {
        const text = project(`  <PropertyGroup>\n    <PostBuildEvent>copy a b\ncopy c d</PostBuildEvent>\n  </PropertyGroup>\n`);
        expect(setBuildEvent(text, 'post', '')).toMatchObject({ outcome: 'removed', text: none });
    });

    it('a new command next to an empty property goes into a target', () => {
        const text = project(`  <PropertyGroup>\n    <PostBuildEvent></PostBuildEvent>\n  </PropertyGroup>\n`);
        const result = setBuildEvent(text, 'post', 'echo x');
        expect(readBuildEvent(result.text, 'post')).toMatchObject({ form: 'target', command: 'echo x' });
        expect(result.text).toContain('<PostBuildEvent></PostBuildEvent>');
    });

    it('refuses what it cannot represent and leaves the text alone', () => {
        const conditioned = project(`  <Target Name="PostBuild" AfterTargets="PostBuildEvent" Condition="'$(OS)' == 'Windows_NT'">\n    <Exec Command="echo win" />\n  </Target>\n`);
        expect(setBuildEvent(conditioned, 'post', 'echo x')).toMatchObject({ outcome: 'refusedConditioned', text: conditioned, line: 5, blockingConditions: ["'$(OS)' == 'Windows_NT'"] });
        const two = project(`  <Target Name="PostBuild" AfterTargets="PostBuildEvent">\n    <Exec Command="echo a" />\n    <Exec Command="echo b" />\n  </Target>\n`);
        expect(setBuildEvent(two, 'post', '')).toMatchObject({ outcome: 'refusedComplex', text: two, line: 5 });
        expect(setBuildEvent('<Project>', 'post', 'x')).toMatchObject({ outcome: 'refusedMalformed', text: '<Project>' });
    });
});
