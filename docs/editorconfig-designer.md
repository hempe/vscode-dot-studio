# EditorConfig designer (.editorconfig)

An `.editorconfig` file opens in a designer, like Visual Studio's [EditorConfig designer](https://learn.microsoft.com/visualstudio/ide/create-portable-custom-editor-options#edit-editorconfig-files): the code style, naming and analyzer rules of your C# code with drop-downs instead of typing option names by hand.

Double-click an `.editorconfig` in the Solution Explorer (or VS Code's Explorer), or open it with Quick Open (Ctrl+P). A new one from Add New Item opens there too.

This happens in a .NET workspace (where the extension runs); elsewhere an `.editorconfig` opens as text, and **Reopen Editor With... > EditorConfig Designer** shows the designer. Diff views and files from Git stay text. The setting `shinobi.editorConfig.openInDesigner` turns it off ([Settings](settings.md)).

The designer has four tabs, as in Visual Studio:

- **Whitespace:** indentation, tabs, new lines, spaces and wrapping (Visual Studio's Text Editor > C# > Code Style > Formatting options).
- **Code Style:** the .NET code-style rules (`var`, braces, expression bodies, pattern matching, `this.`, ...), each with its value and its severity.
- **Naming Style:** the naming rules (interfaces begin with `I`, types in PascalCase, ...), each with its naming style and severity.
- **Analyzers:** the .NET SDK's code-quality (CA) and code-style (IDE) rules, each with its severity.

**Search Settings** above the grid filters the rows of the open tab: by description, group, option name or value.

## What a row shows

Each row is one option:

- **Description:** Visual Studio's text for it, in VS Code's language (English, Chinese, German, Spanish, Brazilian Portuguese; other languages show English). Hover it to see the option's name in the file, such as `csharp_style_var_elsewhere`.
- **Value:** what C# files in this folder get. A yes/no option of the Whitespace tab is a checkbox, the others a drop-down.
- **Severity** (Code Style, Naming Style, Analyzers): how a violation shows: *Refactoring Only* (only as a Quick Action), *Suggestion*, *Warning* or *Error*; *Disabled* turns a naming or analyzer rule off. Code Style offers no *Disabled*, as in Visual Studio (a style is turned off by its value); a file that says `:none` shows *Disabled* all the same, and a new value keeps it.
- **Location:** the `.editorconfig` the value comes from, or *Default* when no file sets it.

The values are those of the C# files in the folder of the opened file:

- Sections for all files (`[*]`) or by extension (`[*.cs]`, `[*.{cs,vb}]`) count, the last one wins.
- Sections for one path or file name (`[src/Generated/*.cs]`) are left out, as in Visual Studio.
- Sections listing patterns (`[{*.cs,*.vb}]`) count like `[*.{cs,vb}]`.
- `.editorconfig` files in parent folders count too, up to one with `root = true`. Their values show with their own location; changing one writes it into the opened file, which then overrides the parent's.

The rows are Visual Studio's options (taken from Roslyn, the C# compiler Visual Studio uses), plus the newer code-style options Visual Studio's options pages show.

## Changing a value

Pick a value, tick a checkbox or pick a severity: the designer writes it into the file at once.

- The tab shows unsaved changes; **Ctrl+S** saves, **Ctrl+Z** (or Edit > Undo) takes the change back.
- A text editor open on the same file shows the change at once.

Where the change goes, as Visual Studio writes it:

- **An option the file already has** gets its new value on its own line. Its spacing and a comment after it stay.
- **A missing option** goes after the last entry of the last section for C# files: a `[*.cs]` section for C# options (`csharp_...`), a `[*]` or `[*.{cs,vb}]` section for .NET options (`dotnet_...`) and options of every language (`indent_size`, `end_of_line`, ...) when there is one.
- **Options of every language set in `[*]`** (`indent_size = 2` there) change in `[*]`, so all file types get the new value. That is what Visual Studio does; to change only C# files, add the option to the `[*.cs]` section in the text.
- **No section for C# files:** a new `[*.cs]` (or `[*.{cs,vb}]`) section is added at the end.

Everything else stays as it was: comments, blank lines, sections and options the designer does not know, their order.

What is written:

- **Code Style:** the value with its severity, `csharp_style_var_elsewhere = false:warning` (Visual Studio's form). Changing only the value keeps the severity, and the other way round.
- **Analyzers:** `dotnet_diagnostic.CA1000.severity = error`.
- **Naming Style:** the rule's style or severity, `dotnet_naming_rule.types_should_be_pascal_case.severity = warning`.

### Naming rules

A file without naming rules shows Visual Studio's three, with the location *Default*:

- **Interface:** begins with `I`.
- **Types:** PascalCase.
- **Non-Field Members:** PascalCase.

Changing one of them first writes all three into the file (with their symbols and styles, as Visual Studio's "Generate .editorconfig file from settings" does), then the change. Naming rules do not mix: once a file has rules, Visual Studio's own no longer apply.

The **Naming Style** drop-down lists the styles the files define (`dotnet_naming_style.<name>`). New rules, symbols and styles are added in the text, as in Visual Studio's designer.

### Analyzer rules

The Analyzers tab lists the rules of the .NET SDK that builds the folder (`dotnet --version` there, which follows `global.json`), grouped by category (Design, Performance, Security, Style, ...).

- A rule the files don't set shows the severity *Default*: the rule's own, which the SDK does not list. Picking *Default* takes the rule's line out of the file (a rule a parent folder's file sets gets `default`).
- The other tabs show at once; the rules follow when `dotnet` has answered.
- When `global.json` asks for an SDK that is not installed, the tab shows the rules of the newest installed SDK and says so.
- Without a .NET SDK the tab says so and stays empty.

A naming rule has no *Default*: a rule without a severity does not apply at all (Roslyn skips it). Use *Disabled* to turn one off.

## The text

**Open in Text Editor** (or **Reopen Editor With... > Text Editor** from the Command Palette or the tab's menu) shows the file as text. That file then stays text until VS Code restarts; other `.editorconfig` files still open in the designer.

To always open `.editorconfig` files as text, turn off `shinobi.editorConfig.openInDesigner`.

## Compared with Visual Studio

- **Analyzers:** Visual Studio lists the rules of every analyzer the projects reference (NuGet analyzer packages too) with their default severity. Here it is the SDK's own rules, and an unset rule shows *Default*.
- **Location:** Visual Studio says *Visual Studio Settings* for a value no file sets: the value of its Tools > Options. VS Code has no such options for C#, so it says *Default* (the .NET default).
- **Visual Basic:** the designer shows the C# options only.
