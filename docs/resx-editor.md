# Resource editor (.resx)

A `.resx` file opens in a table, like Visual Studio's [Resource Explorer](https://learn.microsoft.com/visualstudio/ide/managing-application-resources-dotnet). Each row is one resource:

- **Name**
- **Neutral value:** the value in the `.resx` without a culture
- a column per culture file next to it
- **Comment**

Double-click a `.resx` in the Solution Explorer (or VS Code's Explorer); a culture file such as `Strings.de.resx` opens the same table as `Strings.resx`.

![Labels.resx in the resource editor: Name, Neutral value, a "de German" column for Labels.de.resx and Comment; SoldOut has no German value and is marked "No value", the toolbar counts 6 resources and 1 with missing translations](images/resx-editor.png)

## Culture files

The culture files are the files of the same folder named `<name>.<culture>.resx`: `Strings.de.resx`, `Strings.de-CH.resx`, `Strings.zh-Hans.resx` next to `Strings.resx`. Each gets a column, headed with the culture and its language's name ("de", German).

A name with a dot that is no culture .NET knows, such as `Errors.Validation.resx` or `Messages.Web.resx`, is a file of its own (as for MSBuild, which builds it into the main assembly, not a satellite assembly).

A cell of a culture column that is empty and marked (*No value*) is a **missing translation**. The culture file has no entry for the name, and at run time the neutral value is used (.NET's culture fallback: `de-CH`, then `de`, then the neutral file).

The toolbar counts the resources with missing translations; **Missing translations only** shows just them.

What you do in a culture column:

- **Typing** a value into an empty culture cell adds the entry to that culture file.
- **Emptying** a culture cell removes the entry from the culture file (the translation is missing again, so the neutral value is used). An empty neutral value stays an empty string.
- **Add Language...** asks for a culture name (`fr`, `de-CH`) and creates `Strings.<culture>.resx` with the neutral file's header and no entries; it shows as a new column. The file is written to disk at once and is not part of Ctrl+Z; delete it to take it back.

## Editing

Edit in the cells, as in a spreadsheet:

- **A value or comment:** click the cell and type. Enter or leaving the cell writes it, Shift+Enter starts a new line, Escape goes back.
- **Add:** the last row: name, neutral value and comment, then **Add** (or Enter). The entry goes into the neutral file, after the last entry, formatted like the others.
- **Rename:** change the name in the Name column. The entry is renamed in the neutral file and in every culture file.
- **Remove:** the ✕ at the end of the row removes the entry from the neutral file and every culture file.
- **Filter:** shows the rows whose name, a value or the comment contains the text.

A name must not be empty and must not be in use already (ignoring case: `Title` and `title` would clash in the generated class and in Visual Basic); the editor says so and changes nothing.

Resources that are not strings (an image or file added in Visual Studio, an entry with `type=` or `mimetype=`) are shown read-only: their name and what they are (the file, or the type). Change them in the XML. Removing one removes its entry, not the file it points to.

## Saving, undo and the XML

The editor changes the text of the files, so everything works as in a text editor:

- the tab shows unsaved changes;
- **Ctrl+S** saves;
- **Ctrl+Z** undoes (a rename or remove across several files undoes in all of them);
- an XML editor open on the same file shows the changes at once.

Everything the editor doesn't change stays as it was: the header comment, the schema, `<resheader>` and `<assembly>`, comments, line endings and indentation.

### Culture files are saved with the open file

A change to a culture file is saved together with the file the editor is open on. The editor says which files are changed but not saved yet ("Also changed, saved with Strings.resx: Strings.de.resx"), and Ctrl+S saves them all.

The culture file gets no tab of its own, as in Visual Studio's Resource Explorer. (VS Code opens a changed file without an editor in a background tab; the resource editor closes that tab again.)

A change of a culture column alone marks the tab as unsaved too:

- **Ctrl+Z** in the tab undoes it;
- **File: Revert File** reverts the culture files with the opened one;
- **closing the tab** asks whether to save (**Don't Save** leaves the culture files as they are on disk).

### Files that are not well-formed

A file of the group that is not well-formed XML (a merge conflict, an edit by hand) empties the table. The editor says which file and where, in VS Code's language: "Strings.fr.resx could not be read: Line 3, column 3: <data> is not closed."

Fix it in the XML; the table comes back as soon as the file can be read.

### Open XML

**Open XML** (or Reopen Editor With... > Text Editor from the command palette or the tab's menu) shows the file as XML. To always open `.resx` files as XML, add to your settings:

```json
"workbench.editorAssociations": { "*.resx": "default" }
```

## The generated class (Strings.Designer.cs)

This editor does not write the strongly typed class (`Strings.Designer.cs`, with a property per resource).

In Visual Studio, its `ResXFileCodeGenerator` (the file's *Custom Tool*) rewrites it each time the `.resx` is saved in Visual Studio; **`dotnet build` does not**. So a checked-in `Designer.cs` made by Visual Studio is not updated when you add or rename a resource here.

To have the build generate the class (in `obj`, on every build, in VS Code, Visual Studio and CI alike):

1. Give the `.resx` the `StronglyTyped*` metadata in the project file:

   ```xml
   <ItemGroup>
     <EmbeddedResource Update="Resources\Strings.resx">
       <StronglyTypedFileName>$(IntermediateOutputPath)Strings.Designer.cs</StronglyTypedFileName>
       <StronglyTypedLanguage>CSharp</StronglyTypedLanguage>
       <StronglyTypedNamespace>MyApp.Resources</StronglyTypedNamespace>
       <StronglyTypedClassName>Strings</StronglyTypedClassName>
     </EmbeddedResource>
   </ItemGroup>
   ```

2. Delete the checked-in `Strings.Designer.cs` (and the `Generator` / `LastGenOutput` / `DependentUpon` entries Visual Studio wrote for it).

The class is then compiled with the project (`Strings.Hello`), and the culture files become satellite assemblies as before. Checked with the .NET 10 SDK: `dotnet run` printed the `de` value through the generated `Strings.Hello`.

## What it needs

Nothing beyond the extension: the editor reads and writes the XML itself, without the .NET SDK or a C# extension. It is the default editor for `*.resx` in VS Code (see **Open XML** above to change that).

The culture files are found by their names in the same folder, not through the project file: SDK-style projects embed every `.resx` (and build the culture files into satellite assemblies) without listing them, so a file made by **Add Language...** is built with the next build.

## When something goes wrong

Each message the editor shows, what it means and what to do.

- **`Strings.resx could not be read: ...`** instead of the table: the file (or one of its culture files, named in the message) is not XML the editor can read, with the reason and where (`Line 3, column 3: <data> is not closed.`, `Not a .resx file: <root> is missing.`), in VS Code's language as the rest of the editor. **Open XML**, fix it there (go to the line and column given) and the table comes back. Nothing is changed while the table is not shown.
- **`The change could not be made: the file is read-only or was changed meanwhile.`**: another editor changed it between the table's last update and your edit. The table shows the file as it is now; make the change again.
- **`Failed to save 'Strings.fr.resx': File is read-only.`** (VS Code's message) when saving: the file is write-protected (file permissions, a file under a lock). The change stays in the editor and the file stays listed as *Also changed, saved with ...*; **Overwrite** makes the file writable and saves it, **Revert** drops the change (the cell shows the file's value again). Once the file is writable, the next save of the `.resx` saves it too.
- **`There is already a resource named Title.`** / **`A resource needs a name.`**: see the naming rule above; nothing was changed.
- **`Logo is not a string resource; change it in the XML.`**: the entry is an image, a file or another type; see above.
- **A row marked *Not in the neutral file***: a culture file has an entry the neutral file doesn't (a resource removed from the neutral file elsewhere). At run time nothing can ask for it through the generated class. Type a neutral value to add it to the neutral file, or remove the row.
- **`french is not a culture name.`** in Add Language...: the name must look like a culture name, a two- or three-letter language with optional parts (`de`, `de-CH`, `zh-Hans`, `sr-Latn-RS`). Whether .NET knows the culture is not checked; a culture it doesn't know is never picked at run time.
- **The text in the app doesn't change** after editing here: the build embeds the `.resx`, so rebuild; and see [the generated class](#the-generated-class-stringsdesignercs) if `Strings.Designer.cs` is checked in.

## Differences from Visual Studio

What Visual Studio's Resource Explorer has that this editor doesn't:

- One comment per resource (the neutral file's); Visual Studio's Resource Explorer also keeps comments per translation.
- No placeholder check (`{0}` in one language and not in another), no Access Modifier dropdown (that is the Custom Tool, see above), no adding of images or files: those are edited in the XML.
