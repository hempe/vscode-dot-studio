import {
    addEntryEdits, applyEdits, emptyCultureFile, isCultureName, parseResx, removeEntryEdits, renameEntryEdits, resxGroup, resxRows,
    setCommentEdits, setValueEdits, validateResxName, ResxError, ResxProblem,
} from '../../../../services/resx/resxDocument';

// What Visual Studio writes (header comment shortened; it holds <data> examples, which are not entries)
const VS = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<root>',
    '  <!-- ',
    '    Microsoft ResX Schema ',
    '    <data name="Name1"><value>this is my long string</value><comment>this is a comment</comment></data>',
    '    <data name="Color1" type="System.Drawing.Color, System.Drawing">Blue</data>',
    '  -->',
    '  <xsd:schema id="root" xmlns="" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:msdata="urn:schemas-microsoft-com:xml-msdata">',
    '    <xsd:element name="root" msdata:IsDataSet="true">',
    '      <xsd:complexType><xsd:choice maxOccurs="unbounded"><xsd:element name="data"><xsd:complexType><xsd:sequence>',
    '        <xsd:element name="value" type="xsd:string" minOccurs="0" msdata:Ordinal="1" />',
    '      </xsd:sequence></xsd:complexType></xsd:element></xsd:choice></xsd:complexType>',
    '    </xsd:element>',
    '  </xsd:schema>',
    '  <resheader name="resmimetype">',
    '    <value>text/microsoft-resx</value>',
    '  </resheader>',
    '  <resheader name="version">',
    '    <value>2.0</value>',
    '  </resheader>',
    '  <data name="Hello" xml:space="preserve">',
    '    <value>Hello &amp; welcome &lt;b&gt;</value>',
    '    <comment>Greeting</comment>',
    '  </data>',
    '  <data name="Empty" xml:space="preserve">',
    '    <value />',
    '  </data>',
    '  <assembly alias="System.Windows.Forms" name="System.Windows.Forms, Version=4.0.0.0, Culture=neutral" />',
    '  <data name="Logo" type="System.Resources.ResXFileRef, System.Windows.Forms">',
    '    <value>Resources\\logo.png;System.Drawing.Bitmap, System.Drawing, Version=4.0.0.0, Culture=neutral</value>',
    '  </data>',
    '  <data name="Typed" type="System.String, mscorlib">',
    '    <value><![CDATA[a <raw> value]]></value>',
    '  </data>',
    '</root>',
    '',
].join('\n');

const DE = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<root>',
    '  <resheader name="resmimetype">',
    '    <value>text/microsoft-resx</value>',
    '  </resheader>',
    '  <data name="Hello" xml:space="preserve">',
    '    <value>Hallo</value>',
    '  </data>',
    '</root>',
    '',
].join('\n');

const edit = (text: string, edits: ReturnType<typeof setValueEdits>) => applyEdits(text, edits);

describe('parseResx', () => {
    it('reads the entries under <root>, not the examples in the header comment or the schema', () => {
        const file = parseResx(VS);
        expect(file.entries.map(entry => entry.name)).toEqual(['Hello', 'Empty', 'Logo', 'Typed']);
    });

    it('decodes values and comments', () => {
        const [hello, empty, , typed] = parseResx(VS).entries;
        expect(hello.value).toBe('Hello & welcome <b>');
        expect(hello.comment).toBe('Greeting');
        expect(empty.value).toBe('');
        expect(empty.comment).toBeUndefined();
        expect(typed.value).toBe('a <raw> value');
    });

    it('marks entries that are not strings read-only (files, images), System.String stays editable', () => {
        const entries = parseResx(VS).entries;
        expect(entries.map(entry => entry.readOnly)).toEqual([false, false, true, false]);
        expect(entries[2].kind).toBe('Resources\\logo.png');
    });

    it('detects CRLF and the indentation', () => {
        const file = parseResx(VS.replace(/\n/g, '\r\n'));
        expect(file.eol).toBe('\r\n');
        expect(file.indent).toBe('  ');
        expect(file.childIndent).toBe('    ');
        expect(file.entries[0].value).toBe('Hello & welcome <b>');
    });

    it('reads an empty file as one without entries', () => {
        expect(parseResx('').entries).toEqual([]);
    });

    it('refuses text that is not well-formed', () => {
        expect(() => parseResx('<root><data name="x></root>')).toThrow();
    });

    /** What the reader reports: a code and the details, no English text (the extension host translates it) */
    const problemOf = (run: () => unknown): ResxProblem | undefined => {
        try {
            run();
        } catch (error) {
            return error instanceof ResxError ? error.problem : undefined;
        }
        return undefined;
    };

    it.each<[string, ResxProblem]>([
        ['<root>\n  <!-- open', { code: 'missing', marker: '-->', line: 2, column: 7 }],
        ['<root></ 1>', { code: 'badEndTag', line: 1, column: 7 }],
        ['<root>\n</data>', { code: 'unexpectedEndTag', name: 'data', line: 2, column: 1 }],
        ['<root><1/>', { code: 'badTag', line: 1, column: 7 }],
        ['<root><data name="x"', { code: 'unclosedTag', line: 1, column: 7 }],
        ['<root><data ="x"/>', { code: 'badAttribute', line: 1, column: 13 }],
        ['<root><data name "x"/>', { code: 'equalsExpected', line: 1, column: 18 }],
        ['<root><data name=x/>', { code: 'quoteExpected', line: 1, column: 18 }],
        ['<root><data name="x></root>', { code: 'unclosedAttribute', line: 1, column: 18 }],
        ['<root>\r\n  <data name="x">', { code: 'notClosed', name: 'data', line: 2, column: 3 }],
    ])('reports %j as a code with its line and column', (text, problem) => {
        expect(problemOf(() => parseResx(text))).toEqual(problem);
    });

    it('reports a missing resource, a read-only one and a file without <root> as codes', () => {
        expect(problemOf(() => setValueEdits(VS, 'Nope', 'x'))).toEqual({ code: 'noResource', name: 'Nope' });
        expect(problemOf(() => setValueEdits(VS, 'Logo', 'x'))).toEqual({ code: 'notString', name: 'Logo' });
        expect(problemOf(() => addEntryEdits('<?xml version="1.0"?>\n<other />', { name: 'A', value: 'a' }))).toEqual({ code: 'noRoot' });
    });
});

describe('edits', () => {
    it('round trip: no edit, same text', () => {
        expect(applyEdits(VS, [])).toBe(VS);
    });

    it('sets a value and touches nothing else', () => {
        const text = edit(VS, setValueEdits(VS, 'Hello', 'Hi <you> & me'));
        expect(text).toBe(VS.replace('Hello &amp; welcome &lt;b&gt;', 'Hi &lt;you&gt; &amp; me'));
        expect(parseResx(text).entries[0].value).toBe('Hi <you> & me');
    });

    it('fills a self-closing <value />', () => {
        const text = edit(VS, setValueEdits(VS, 'Empty', 'now'));
        expect(text).toContain('  <data name="Empty" xml:space="preserve">\n    <value>now</value>\n  </data>');
    });

    it('writes new lines in a value with the file\'s line ending', () => {
        const crlf = VS.replace(/\n/g, '\r\n');
        const text = edit(crlf, setValueEdits(crlf, 'Hello', 'one\ntwo'));
        expect(text).toContain('<value>one\r\ntwo</value>');
        expect(parseResx(text).entries[0].value).toBe('one\ntwo');
    });

    it('refuses to edit a read-only entry', () => {
        expect(() => setValueEdits(VS, 'Logo', 'x')).toThrow();
    });

    it('changes, adds and removes a comment', () => {
        const changed = edit(VS, setCommentEdits(VS, 'Hello', 'Shown on start'));
        expect(changed).toContain('<comment>Shown on start</comment>');
        const removed = edit(VS, setCommentEdits(VS, 'Hello', ''));
        expect(removed).toContain('  <data name="Hello" xml:space="preserve">\n    <value>Hello &amp; welcome &lt;b&gt;</value>\n  </data>');
        const added = edit(DE, setCommentEdits(DE, 'Hello', 'Gruss'));
        expect(added).toContain('    <value>Hallo</value>\n    <comment>Gruss</comment>\n  </data>');
        const toEmptyValue = edit(VS, setCommentEdits(VS, 'Empty', 'c'));
        expect(toEmptyValue).toContain('    <value />\n    <comment>c</comment>\n  </data>');
    });

    it('adds an entry after the last one, formatted like the others', () => {
        const text = edit(VS, addEntryEdits(VS, { name: 'Bye', value: 'Good bye', comment: 'At the end' }));
        expect(text).toContain([
            '  <data name="Typed" type="System.String, mscorlib">',
            '    <value><![CDATA[a <raw> value]]></value>',
            '  </data>',
            '  <data name="Bye" xml:space="preserve">',
            '    <value>Good bye</value>',
            '    <comment>At the end</comment>',
            '  </data>',
            '</root>',
        ].join('\n'));
        expect(parseResx(text).entries.map(entry => entry.name)).toEqual(['Hello', 'Empty', 'Logo', 'Typed', 'Bye']);
    });

    it('adds the first entry of a file without entries after the headers', () => {
        const none = emptyCultureFile(DE);
        expect(parseResx(none).entries).toEqual([]);
        expect(none).toContain('<resheader name="resmimetype">');
        const text = edit(none, addEntryEdits(none, { name: 'A', value: '1' }));
        expect(text).toContain('  </resheader>\n  <data name="A" xml:space="preserve">\n    <value>1</value>\n  </data>\n</root>');
    });

    it('adds to an empty file by writing a whole .resx', () => {
        const text = edit('', addEntryEdits('', { name: 'A', value: '1' }));
        expect(text).toContain('<resheader name="resmimetype">');
        expect(parseResx(text).entries.map(entry => [entry.name, entry.value])).toEqual([['A', '1']]);
    });

    it('renames an entry (escaping the attribute)', () => {
        const text = edit(VS, renameEntryEdits(VS, 'Hello', 'Hello"2'));
        expect(text).toContain('<data name="Hello&quot;2" xml:space="preserve">');
        expect(parseResx(text).entries[0].name).toBe('Hello"2');
    });

    it("renames an entry whose name is in single quotes to a name with ' (the file stays well-formed)", () => {
        const single = VS.replace('<data name="Hello"', "<data name='Hello'");
        const text = edit(single, renameEntryEdits(single, 'Hello', "Don't"));
        expect(text).toContain("<data name='Don&apos;t'");
        expect(parseResx(text).entries[0].name).toBe("Don't");
    });

    it('removes an entry with its line', () => {
        const text = edit(VS, removeEntryEdits(VS, 'Empty'));
        expect(text).toBe(VS.replace('  <data name="Empty" xml:space="preserve">\n    <value />\n  </data>\n', ''));
    });

    it('removing a missing entry changes nothing', () => {
        expect(removeEntryEdits(DE, 'Nope')).toEqual([]);
        expect(renameEntryEdits(DE, 'Nope', 'X')).toEqual([]);
    });

    it('several edits of one file apply together (rename + value)', () => {
        const text = applyEdits(VS, [...renameEntryEdits(VS, 'Hello', 'Greeting'), ...setValueEdits(VS, 'Hello', 'Hi')]);
        expect(parseResx(text).entries[0]).toMatchObject({ name: 'Greeting', value: 'Hi', comment: 'Greeting' });
    });

    it('emptyCultureFile keeps the header and drops the entries', () => {
        const text = emptyCultureFile(VS);
        expect(parseResx(text).entries).toEqual([]);
        expect(text).toContain('<xsd:schema');
        expect(text).toContain('<assembly alias="System.Windows.Forms"');
    });
});

describe('validateResxName', () => {
    it('refuses empty names and names in use (ignoring case), allows the entry\'s own name', () => {
        expect(validateResxName('  ', ['A'])).toBe('empty');
        expect(validateResxName('a', ['A'])).toBe('duplicate');
        expect(validateResxName('B', ['A'])).toBeUndefined();
        expect(validateResxName('a', ['A'], 'A')).toBeUndefined();
    });

    it('compares the name as it is written: without spaces before and after (#131)', () => {
        expect(validateResxName('A ', ['A'])).toBe('duplicate');
        expect(validateResxName(' a', ['A'])).toBe('duplicate');
    });
});

describe('resxGroup', () => {
    const siblings = ['Strings.resx', 'Strings.de.resx', 'Strings.de-CH.resx', 'Strings.Designer.cs', 'Other.resx', 'Other.fr.resx', 'Errors.Validation.resx'];

    it('finds the culture files of the neutral file', () => {
        expect(resxGroup('Strings.resx', siblings)).toEqual({ neutral: 'Strings.resx', cultures: [{ culture: 'de', file: 'Strings.de.resx' }, { culture: 'de-CH', file: 'Strings.de-CH.resx' }] });
    });

    it('a culture file opens its whole group', () => {
        expect(resxGroup('Strings.de-CH.resx', siblings).neutral).toBe('Strings.resx');
    });

    it('a dotted name that is no culture is a neutral file of its own', () => {
        expect(resxGroup('Errors.Validation.resx', siblings)).toEqual({ neutral: 'Errors.Validation.resx', cultures: [] });
    });

    it('a short dotted name that is no real culture is a neutral file of its own (as MSBuild AssignCulture)', () => {
        const files = ['Messages.resx', 'Messages.Web.resx', 'Messages.App.resx', 'Messages.fr.resx', 'Messages.zh-Hans.resx', 'Messages.sr-Latn-RS.resx'];
        expect(resxGroup('Messages.resx', files).cultures.map(c => c.culture)).toEqual(['fr', 'sr-Latn-RS', 'zh-Hans']);
        expect(resxGroup('Messages.Web.resx', files)).toEqual({ neutral: 'Messages.Web.resx', cultures: [] });
        expect(resxGroup('Messages.de-XX.resx', ['Messages.resx', 'Messages.de-XX.resx'])).toEqual({ neutral: 'Messages.de-XX.resx', cultures: [] });
    });

    it('isCultureName: real .NET cultures only', () => {
        for (const name of ['de', 'de-CH', 'zh-Hans', 'sr-Latn-RS', 'es-419', 'zh-CHS', 'qps-ploc']) {
            expect(isCultureName(name)).toBe(true);
        }
        for (const name of ['Web', 'App', 'api', 'ui', 'db', 'core', 'de-XX', 'Designer', '', 'x']) {
            expect(isCultureName(name)).toBe(false);
        }
    });

    it('a culture file without its neutral file stands alone', () => {
        expect(resxGroup('Lonely.it.resx', ['Lonely.it.resx'])).toEqual({ neutral: 'Lonely.it.resx', cultures: [] });
    });
});

describe('resxRows', () => {
    it('one row per name, the cultures beside, names only in a culture file at the end', () => {
        const de = edit(DE, addEntryEdits(DE, { name: 'Orphan', value: 'Waise' }));
        const rows = resxRows(parseResx(VS), [{ culture: 'de', file: parseResx(de) }]);
        expect(rows.map(row => [row.name, row.value, row.cultures.de, row.inNeutral])).toEqual([
            ['Hello', 'Hello & welcome <b>', 'Hallo', true],
            ['Empty', '', undefined, true],
            ['Logo', 'Resources\\logo.png;System.Drawing.Bitmap, System.Drawing, Version=4.0.0.0, Culture=neutral', undefined, true],
            ['Typed', 'a <raw> value', undefined, true],
            ['Orphan', undefined, 'Waise', false],
        ]);
        expect(rows[2].readOnly).toBe(true);
    });
});

describe('odd but valid .resx text', () => {
    const wrap = (data: string) => `<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <!DOCTYPE x>\n${data}\n</root>\n`;

    it('character references and CDATA next to text are read as XML reads them; a CDATA that is not closed is an error', () => {
        const file = parseResx(wrap('  <data name="A&#x26;B"><value>&#169;&#x41; &unknown; <![CDATA[<b>]]> tail</value></data>'));
        expect(() => parseResx(wrap('  <data name="Open"><value><![CDATA[never closed'))).toThrow(ResxError);
        expect(file.entries[0].name).toBe('A&B');
        expect(file.entries[0].value).toBe('©A &unknown; <b> tail');
    });

    it('a character reference beyond Unicode is not well-formed: the file is refused (as .NET\'s XmlReader refuses it)', () => {
        expect(() => parseResx(wrap('  <data name="Big"><value>&#x110000;</value></data>'))).toThrow();
    });

    it('an entry with a mimetype is read-only, its kind the mimetype', () => {
        const [entry] = parseResx(wrap('  <data name="Blob" mimetype="application/x-microsoft.net.object.binary.base64"><value>AAEAAAD</value></data>')).entries;
        expect(entry).toMatchObject({ readOnly: true, kind: 'application/x-microsoft.net.object.binary.base64' });
    });

    it('a <data> without <value> gets one when its value is set', () => {
        const text = wrap('  <data name="Bare" xml:space="preserve"></data>');
        const changed = applyEdits(text, setValueEdits(text, 'Bare', 'x'));
        expect(parseResx(changed).entries[0].value).toBe('x');
    });

    it('comments: a self-closing <comment /> is filled; a self-closing <data /> gets a comment; one on the same line is removed with it', () => {
        const selfClosingComment = wrap('  <data name="A" xml:space="preserve">\n    <value>a</value>\n    <comment />\n  </data>');
        expect(applyEdits(selfClosingComment, setCommentEdits(selfClosingComment, 'A', 'note'))).toContain('<value>a</value>\n    <comment>note</comment>\n  </data>');

        const selfClosingData = wrap('  <data name="B" />');
        const withComment = applyEdits(selfClosingData, setCommentEdits(selfClosingData, 'B', 'note'));
        expect(parseResx(withComment).entries[0]).toMatchObject({ name: 'B', value: '', comment: 'note' });

        const sameLine = wrap('  <data name="C" xml:space="preserve"><value>c</value><comment>old</comment></data>');
        const removed = applyEdits(sameLine, setCommentEdits(sameLine, 'C', ''));
        expect(removed).toContain('<data name="C" xml:space="preserve"><value>c</value></data>');
        expect(setCommentEdits(wrap('  <data name="D"><value>d</value></data>'), 'D', '')).toEqual([]);
    });

    it('a new entry in an empty <root>: on its own line, also when </root> follows <root> directly', () => {
        const lines = '<?xml version="1.0" encoding="utf-8"?>\n<root>\n</root>\n';
        expect(applyEdits(lines, addEntryEdits(lines, { name: 'N', value: 'v' })))
            .toBe('<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <data name="N" xml:space="preserve">\n    <value>v</value>\n  </data>\n</root>\n');
        const tight = '<root></root>';
        expect(parseResx(applyEdits(tight, addEntryEdits(tight, { name: 'N', value: '' }))).entries[0]).toMatchObject({ name: 'N', value: '' });
    });
});
