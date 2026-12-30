import { xmlToClasses as generate } from '../../../../../services/code/pasteAsClasses/xmlToClasses';

function xmlToClasses(xml: string): string {
    const result = generate(xml);
    if ('code' in result) {
        return result.code;
    }
    throw new Error(`invalid at ${result.offset}`);
}

/** A property of xsd.exe's form, indented for a class body */
const property = (type: string, name: string, attribute?: string, field = `${name.replace(/^@/, '')}Field`) => [
    '    /// <remarks/>',
    ...attribute ? [`    [${attribute}]`] : [],
    `    public ${type} ${name}`,
    '    {',
    '        get',
    '        {',
    `            return this.${field};`,
    '        }',
    '        set',
    '        {',
    `            this.${field} = value;`,
    '        }',
    '    }',
].join('\n');

describe('xmlToClasses (Paste XML As Classes)', () => {
    it("gives Visual Studio's output for the sample of its documentation, character for character", () => {
        // learn.microsoft.com/visualstudio/ide/paste-json-xml, "XML": the sample and Visual Studio's code for it (without the
        // `using System;` and the namespace around it, which were in the file before the paste)
        const xml = `<root>
 <color>
  <id>01</id>
  <name>red</name>
  <type>primary</type>
 </color>
 <color>
  <id>02</id>
  <name>green</name>
  <type>secondary</type>
 </color>
</root>`;
        const expected = `// NOTE: Generated code may require at least .NET Framework 4.5 or .NET Core/Standard 2.0.
/// <remarks/>
[System.SerializableAttribute()]
[System.ComponentModel.DesignerCategoryAttribute("code")]
[System.Xml.Serialization.XmlTypeAttribute(AnonymousType = true)]
[System.Xml.Serialization.XmlRootAttribute(Namespace = "", IsNullable = false)]
public partial class root
{

    private rootColor[] colorField;

    /// <remarks/>
    [System.Xml.Serialization.XmlElementAttribute("color")]
    public rootColor[] color
    {
        get
        {
            return this.colorField;
        }
        set
        {
            this.colorField = value;
        }
    }
}

/// <remarks/>
[System.SerializableAttribute()]
[System.ComponentModel.DesignerCategoryAttribute("code")]
[System.Xml.Serialization.XmlTypeAttribute(AnonymousType = true)]
public partial class rootColor
{

    private byte idField;

    private string nameField;

    private string typeField;

    /// <remarks/>
    public byte id
    {
        get
        {
            return this.idField;
        }
        set
        {
            this.idField = value;
        }
    }

    /// <remarks/>
    public string name
    {
        get
        {
            return this.nameField;
        }
        set
        {
            this.nameField = value;
        }
    }

    /// <remarks/>
    public string type
    {
        get
        {
            return this.typeField;
        }
        set
        {
            this.typeField = value;
        }
    }
}`;
        expect(xmlToClasses(xml)).toBe(expected);
    });

    it('picks the narrowest type all samples fit', () => {
        const xml = `<?xml version="1.0" encoding="utf-8"?>
<r>
  <i><b>true</b><u8>255</u8><s8>-5</s8><u16>300</u16><s16>-300</s16><u32>70000</u32><s32>-70000</s32><u64>5000000000</u64><s64>-5000000000</s64><dec>1.25</dec><when>2024-05-01T10:20:30</when><day>2024-05-01</day><at>10:20:30</at><s>text</s><e/></i>
  <i><b>false</b><u8>0</u8><s8>5</s8><u16>1</u16><s16>2</s16><u32>3</u32><s32>4</s32><u64>5</u64><s64>6</s64><dec>2</dec><when>2024-05-02T00:00:00Z</when><day>2024-05-02</day><at>00:00:00</at><s>12</s><e></e></i>
</r>`;
        const output = xmlToClasses(xml);
        for (const [type, name] of [
            ['bool', 'b'], ['byte', 'u8'], ['sbyte', 's8'], ['ushort', 'u16'], ['short', 's16'], ['uint', 'u32'], ['int', 's32'],
            ['ulong', 'u64'], ['long', 's64'], ['decimal', 'dec'], ['System.DateTime', 'when'], ['System.DateTime', 'day'], ['string', 's'],
            ['object', 'e'],
        ]) {
            expect(output).toContain(`    private ${type} ${name}Field;`);
        }
        expect(output).toContain(property('System.DateTime', 'day', 'System.Xml.Serialization.XmlElementAttribute(DataType = "date")'));
        expect(output).toContain(property('System.DateTime', 'at', 'System.Xml.Serialization.XmlElementAttribute(DataType = "time")'));
        // One `i` in each `r`... no: two, so an array
        expect(output).toContain(property('rI[]', 'i', 'System.Xml.Serialization.XmlElementAttribute("i")'));
    });

    it('writes attributes after the elements, and the text of an element with attributes as Value', () => {
        const xml = '<book id="7" lang="en"><title lang="de">Titel</title><price currency="CHF">12.50</price></book>';
        const output = xmlToClasses(xml);
        expect(output).toContain('public partial class book\n');
        expect(output).toContain('public partial class bookTitle\n');
        expect(output).toContain('public partial class bookPrice\n');
        expect(output.indexOf('private bookTitle titleField;')).toBeLessThan(output.indexOf('private byte idField;'));
        expect(output).toContain(property('byte', 'id', 'System.Xml.Serialization.XmlAttributeAttribute()'));
        expect(output).toContain(property('string', 'lang', 'System.Xml.Serialization.XmlAttributeAttribute()'));
        expect(output).toContain(property('decimal', 'Value', 'System.Xml.Serialization.XmlTextAttribute()'));
        expect(output).toContain(property('string', 'Value', 'System.Xml.Serialization.XmlTextAttribute()'));
    });

    it('makes a wrapper around one repeated element an array with XmlArrayItemAttribute', () => {
        const xml = '<order><lines><line><sku>A</sku></line><line><sku>B</sku></line></lines><tags><tag>x</tag><tag>y</tag></tags></order>';
        const output = xmlToClasses(xml);
        expect(output).toContain(property('orderLinesLine[]', 'lines', 'System.Xml.Serialization.XmlArrayItemAttribute("line", IsNullable = false)'));
        expect(output).toContain(property('string[]', 'tags', 'System.Xml.Serialization.XmlArrayItemAttribute("tag", IsNullable = false)'));
        expect(output).toContain('public partial class orderLinesLine\n');
        expect(output).not.toContain('class orderLines\n');
    });

    it('gives optional value types a ...Specified property', () => {
        const xml = '<r><i n="1"><v>1</v><s>a</s></i><i><s>b</s></i></r>';
        const output = xmlToClasses(xml);
        expect(output).toContain('    private byte vField;\n\n    private bool vFieldSpecified;');
        expect(output).toContain(property('bool', 'vSpecified', 'System.Xml.Serialization.XmlIgnoreAttribute()', 'vFieldSpecified'));
        expect(output).toContain(property('bool', 'nSpecified', 'System.Xml.Serialization.XmlIgnoreAttribute()', 'nFieldSpecified'));
        // A reference type needs none
        expect(output).not.toContain('sSpecified');
    });

    it('keeps the default namespace of the root on every class', () => {
        const output = xmlToClasses('<feed xmlns="http://www.w3.org/2005/Atom" xmlns:x="urn:x"><entry x:id="1"><title>a</title></entry></feed>');
        expect(output).toContain('[System.Xml.Serialization.XmlTypeAttribute(AnonymousType = true, Namespace = "http://www.w3.org/2005/Atom")]\n[System.Xml.Serialization.XmlRootAttribute(Namespace = "http://www.w3.org/2005/Atom", IsNullable = false)]\npublic partial class feed');
        expect(output).toContain('[System.Xml.Serialization.XmlTypeAttribute(AnonymousType = true, Namespace = "http://www.w3.org/2005/Atom")]\npublic partial class feedEntry');
        expect(output).toContain('private byte idField;');
    });

    it('names that are no C# identifier keep the XML name in the attribute', () => {
        const output = xmlToClasses('<my-root class="a" data-id="1"><first-name>x</first-name><event>e</event></my-root>');
        expect(output).toContain('[System.Xml.Serialization.XmlRootAttribute("my-root", Namespace = "", IsNullable = false)]\npublic partial class myroot');
        expect(output).toContain(property('string', 'firstname', 'System.Xml.Serialization.XmlElementAttribute("first-name")'));
        expect(output).toContain(property('string', '@event'));
        expect(output).toContain(property('string', '@class', 'System.Xml.Serialization.XmlAttributeAttribute()'));
        expect(output).toContain(property('byte', 'dataid', 'System.Xml.Serialization.XmlAttributeAttribute("data-id")'));
    });

    it('mixed content is a Text array', () => {
        expect(xmlToClasses('<p>Hello <b>you</b> there</p>')).toContain(property('string[]', 'Text', 'System.Xml.Serialization.XmlTextAttribute()'));
    });

    it('reads entities, CDATA and comments', () => {
        const output = xmlToClasses('<!-- c --><!DOCTYPE r><r><a>&lt;x&gt;</a><b><![CDATA[1 < 2]]></b><!-- d --><c>&#49;</c></r>');
        expect(output).toContain('private string aField;');
        expect(output).toContain('private string bField;');
        expect(output).toContain('private byte cField;');
    });

    it('refuses text that is no XML', () => {
        expect(generate('{"a":1}')).toEqual({ problem: 'invalid', offset: 0 });
        expect(generate('<a><b></a>')).toEqual({ problem: 'invalid', offset: 6 });
        expect(generate('<a></a><b/>')).toEqual({ problem: 'invalid', offset: 7 });
        expect(generate('<a>')).toMatchObject({ problem: 'invalid' });
        expect(generate('')).toMatchObject({ problem: 'invalid' });
    });
});
