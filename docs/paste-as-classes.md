# Paste JSON / XML As Classes

Visual Studio's Edit > Paste Special > **Paste JSON As Classes** and **Paste XML As Classes**: copy a JSON or XML sample (a response, a config file, a feed), put the cursor in a C# file where the classes go, and paste it as C# classes.

## How to use it

1. Copy the JSON or XML text.
2. In a C# file, put the cursor where the classes go (in a namespace, or at the end of the file with a file-scoped namespace). A selection is replaced.
3. Right-click > **Paste Special** > **Paste JSON As Classes** or **Paste XML As Classes**, or run **.NET: Paste JSON As Classes** / **.NET: Paste XML As Classes** from the command palette.

The classes go in at the cursor. Every line after the first is indented like the line the cursor is in, in the editor's indentation (spaces or tabs). Undo (Ctrl+Z) takes them out again.

Text that is not JSON or XML is not pasted: a message says what is wrong with it (the first syntax error and where it is).

The commands are on the editor's context menu and in the command palette only in C# files. They need nothing else: no C# extension, no build, no network. Visual Basic files are not supported (Visual Studio also pastes Visual Basic classes).

## JSON

The output is Visual Studio 2022's: one class per JSON object, properties named exactly as in the JSON, no attributes.

**Property names stay as in the JSON.** Visual Studio has no option for PascalCase names with `[JsonPropertyName]`, and neither does this command: `numberKey` stays `numberKey`. The classes then read and write the JSON as it is with both serializers, `System.Text.Json` (case-sensitive by default) and Json.NET. To rename a property, rename it and add `[JsonPropertyName("numberKey")]` yourself.

| JSON | C# |
|---|---|
| The root object | `public class Rootobject` |
| A root array (`[...]`) | `Rootobject` with `public Class1[] Property1` (or `int[]`, `string[]`, ...) |
| An object in property `address` | `public Address address`, and a class `Address` |
| An array of objects in `Colors`, `categories`, `data` | `Color[]`, `Category[]`, `Datum[]`: the class is named after the singular |
| A whole number | `int`, or `long` when it doesn't fit |
| A number with a point or an exponent | `float` |
| `true` / `false` | `bool` |
| A string with an ISO date (`2024-05-01`, `2024-05-01T10:20:30Z`) | `DateTime` |
| Any other string | `string` |
| `null`, or values of different kinds | `object` |
| An empty array | `object[]` |
| A property name that is no C# name (`first-name`, `1st`, `class`) | `firstname`, `_1st`, `@class` |

The items of an array are merged:

- the class has every property that any item has;
- a number that is whole in one item and has a point in another is `float`;
- two different objects with the same property name get `Address` and `Address1`.

**Nulls.** A value that is `null` in one item and a number, `bool` or date in another becomes nullable (`int?`). A `null` on its own (no other value seen) stays `object`, as in Visual Studio.

When the nullable context is on where you paste, reference types that were `null` somewhere get `?` too (`string?`, `Address?`, `object?`). The context is on with the project's `<Nullable>enable</Nullable>` or `annotations` (also from a `Directory.Build.props` above it), or with a `#nullable enable` before the cursor.

`DateTime` needs `using System;`; projects with `<ImplicitUsings>enable</ImplicitUsings>` (the default of new projects) have it.

### Tested against Visual Studio's output

The generator is a function of its own, tested in `src/test/unit/services/code/pasteAsClasses/` with these samples:

- **Visual Studio's documentation** ([Paste JSON or XML as classes](https://learn.microsoft.com/visualstudio/ide/paste-json-xml)): the `Colors` sample gives the classes of the documentation's screenshot of Visual Studio 2022, character for character:

  ```csharp
  public class Rootobject
  {
      public Color[] Colors { get; set; }
  }

  public class Color
  {
      public int numberKey { get; set; }
      public bool isPrimary { get; set; }
      public string[] listColors { get; set; }
  }
  ```
- **The rules of the table above**, each with its own sample: the types of numbers, dates and `null`; root arrays (`Rootobject` / `Class1` / `Property1`); singular class names; merged array items; names that are no C# name; numbers too big for JavaScript's numbers (read from the text, so `9007199254740993` is a `long`); keys kept in the order written.

Not compared with a Visual Studio run (we have none here):

- how Visual Studio types a value that is `null` in one array item and a number in another;
- the order of the classes when objects nest deeper than one level (here: each class right after the class that first uses it);
- how Visual Studio names a property whose JSON name has no letter or digit at all (here: `Property`);
- whether it reuses one class for two objects of the same shape (here: `Item` and `Item1`).

## XML

The output is what Visual Studio writes: xsd.exe's classes for the schema it infers from the sample. That is:

- a `public partial class` per element with attributes or child elements;
- private fields, and properties with `XmlSerializer` attributes;
- the note `// NOTE: Generated code may require at least .NET Framework 4.5 or .NET Core/Standard 2.0.` at the top.

| XML | C# |
|---|---|
| The root element `root` | `public partial class root` with `[XmlRoot(Namespace = "", IsNullable = false)]` |
| A child element with attributes or children, `color` under `root` | a class `rootColor` (the path of names) |
| An element that comes more than once in a parent | an array with `[XmlElement("color")]` |
| A wrapper with one repeated element (`<lines><line/><line/></lines>`) | `rootLinesLine[] lines` with `[XmlArrayItem("line", IsNullable = false)]` |
| An attribute | a property with `[XmlAttribute]`, after the elements |
| Text in an element with attributes | `Value` with `[XmlText]`; text between child elements: `string[] Text` |
| Values | the narrowest type all samples fit: `byte` (`01`), `sbyte` (`-5`), `ushort`, `short`, `uint`, `int`, `ulong`, `long`, `decimal` (`1.25`), `bool` (`true`/`false`), `System.DateTime` (with `DataType = "date"` or `"time"` for a date or a time alone), else `string`; an empty element `object` |
| A number, `bool` or date missing in some parents, or an attribute missing on some elements | its `...Specified` property with `[XmlIgnore]` |
| The root's default namespace (`xmlns="..."`) | `Namespace = "..."` on every class |
| A name that is no C# name (`first-name`, `class`) | `firstname` with `[XmlElement("first-name")]`, `@class` |

Tested against **Visual Studio's documentation** ([Paste JSON or XML as classes](https://learn.microsoft.com/visualstudio/ide/paste-json-xml)): its `root`/`color` sample gives the documentation's code character for character (without the `using System;` and the namespace around it, which were in the file before the paste). Each row of the table has a sample of its own too.

Not compared with a Visual Studio run:

- prefixed namespaces other than the root's default one (their elements are read by their local name, without a `Namespace`);
- DTDs (skipped).
