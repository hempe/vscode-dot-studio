# Resource editor (.resx)

A `.resx` file opens in a table, like Visual Studio's [Resource Explorer](https://learn.microsoft.com/visualstudio/ide/managing-application-resources-dotnet): one row per resource with its **Name**, the **Neutral value** (the `.resx` without a culture), a column per culture file next to it and the **Comment**. Double-click a `.resx` in the Solution Explorer (or VS Code's Explorer); a culture file such as `Strings.de.resx` opens the same table as `Strings.resx`.

## Culture files

The culture files are the files of the same folder named `<name>.<culture>.resx`: `Strings.de.resx`, `Strings.de-CH.resx`, `Strings.zh-Hans.resx` next to `Strings.resx`. Each gets a column, headed with the culture and its language's name ("de", German). A name with a dot that is no culture, such as `Errors.Validation.resx`, is a file of its own.

A cell of a culture column that is empty and marked (*No value*) is a **missing translation**: the culture file has no entry for the name, and at run time the neutral value is used (.NET's culture fallback: `de-CH`, then `de`, then the neutral file). The toolbar counts the resources with missing translations; **Missing translations only** shows just them.

- Typing a value into an empty culture cell adds the entry to that culture file.
- Emptying a culture cell removes the entry from the culture file (the translation is missing again, so the neutral value is used). An empty neutral value stays an empty string.
- **Add Language...** asks for a culture name (`fr`, `de-CH`) and creates `Strings.<culture>.resx` with the neutral file's header and no entries; it shows as a new column.

## Editing

- **A value or comment:** click the cell and type. Enter or leaving the cell writes it, Shift+Enter starts a new line, Escape goes back.
- **Add:** the last row: name, neutral value and comment, then **Add** (or Enter). The entry goes into the neutral file, after the last entry, formatted like the others.
- **Rename:** change the name in the Name column. The entry is renamed in the neutral file and in every culture file.
- **Remove:** the ✕ at the end of the row removes the entry from the neutral file and every culture file.
- **Filter:** shows the rows whose name, a value or the comment contains the text.

A name must not be empty and must not be in use already (ignoring case: `Title` and `title` would clash in the generated class and in Visual Basic); the editor says so and changes nothing.

Resources that are not strings (an image or file added in Visual Studio, an entry with `type=` or `mimetype=`) are shown read-only: their name and what they are (the file, or the type). Change them in the XML. Removing one removes its entry, not the file it points to.

## Saving, undo and the XML

The editor changes the text of the files, so everything works as in a text editor: the tab shows unsaved changes, **Ctrl+S** saves, **Ctrl+Z** undoes (a rename or remove across several files undoes in all of them), and an XML editor open on the same file shows the changes at once. Everything the editor doesn't change stays as it was: the header comment, the schema, `<resheader>` and `<assembly>`, comments, line endings and indentation.

A change to a culture file is saved together with the file the editor is open on: the editor says which files are changed but not saved yet ("Also changed, saved with Strings.resx: Strings.de.resx"), and Ctrl+S saves them all.

A file of the group that is not well-formed XML (a merge conflict, an edit by hand) empties the table, and the editor says which file and where, in VS Code's language: "Strings.fr.resx could not be read: Line 3, column 3: <data> is not closed." Fix it in the XML; the table comes back as soon as the file can be read.

**Open XML** (or Reopen Editor With... > Text Editor from the command palette or the tab's menu) shows the file as XML. To always open `.resx` files as XML, add to your settings:

```json
"workbench.editorAssociations": { "*.resx": "default" }
```

## The generated class (Strings.Designer.cs)

This editor does not write the strongly typed class (`Strings.Designer.cs`, with a property per resource). In Visual Studio, its `ResXFileCodeGenerator` (the file's *Custom Tool*) rewrites it each time the `.resx` is saved in Visual Studio; **`dotnet build` does not**, so a checked-in `Designer.cs` made by Visual Studio is not updated when you add or rename a resource here.

To have the build generate the class (in `obj`, on every build, in VS Code, Visual Studio and CI alike), give the `.resx` the `StronglyTyped*` metadata in the project file and delete the checked-in `Strings.Designer.cs` (and the `Generator` / `LastGenOutput` / `DependentUpon` entries Visual Studio wrote for it):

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

The class is then compiled with the project (`Strings.Hello`), and the culture files become satellite assemblies as before. Checked with the .NET 10 SDK: `dotnet run` printed the `de` value through the generated `Strings.Hello`.

## Differences from Visual Studio

- One comment per resource (the neutral file's); Visual Studio's Resource Explorer also keeps comments per translation.
- No placeholder check (`{0}` in one language and not in another), no Access Modifier dropdown (that is the Custom Tool, see above), no adding of images or files: those are edited in the XML.
