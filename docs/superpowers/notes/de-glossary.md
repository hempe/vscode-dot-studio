# German glossary (de)

The terms `package.nls.de.json` and `l10n/bundle.l10n.de.json` use, so a native speaker can review the translation quickly. Visual Studio's own German UI wins; VS Code's German language pack for VS Code's own parts (palette, settings, side bar). Code words stay English (`override`, `abstract`, `VersionOverride`, type, file and setting names, `dotnet` commands, MSBuild properties). Placeholders `{0}` unchanged; "..." stays "..." (Visual Studio's German menus write "Hinzufügen...", three dots), "…" stays "…". Address: "Sie" (Visual Studio and VS Code both use it), never "du".

Sources:
- **L** a page of Microsoft Learn in German, read for this list (2026-12-24): [Projektmappen-Explorer](https://learn.microsoft.com/de-de/visualstudio/ide/use-solution-explorer?view=vs-2022), [Test-Explorer](https://learn.microsoft.com/de-de/visualstudio/test/run-unit-tests-with-test-explorer?view=vs-2022), [Ausnahmeeinstellungen](https://learn.microsoft.com/de-de/visualstudio/debugger/managing-exceptions-with-the-debugger?view=vs-2022)
- **VS** Visual Studio's German UI as known (menus and dialogs of VS 2022), not looked up again: please check these first
- **VSC** VS Code's German language pack (MS-CEINTL.vscode-language-pack-de)

## The 20 most important

| English | German | Source |
| --- | --- | --- |
| Solution Explorer | Projektmappen-Explorer | L |
| Solution | Projektmappe | L |
| Solution Folder | Projektmappenordner | VS |
| Project | Projekt | L |
| Set as Startup Project / Startup Project | Als Startprojekt festlegen / Startprojekt | VS (L: "Startprojekte festlegen") |
| Configuration Manager | Konfigurations-Manager | VS |
| Manage NuGet Packages... | NuGet-Pakete verwalten... | VS |
| NuGet Package Manager | NuGet-Paket-Manager | VS |
| Browse / Installed / Updates / Consolidate | Durchsuchen / Installiert / Updates / Konsolidieren | VS |
| Include prerelease | Vorabversion einbeziehen | VS |
| Error List | Fehlerliste | VS |
| Exception Settings | Ausnahmeeinstellungen | L |
| Connected Services | Verbundene Dienste | VS |
| Test Explorer | Test-Explorer | L |
| Publish... | Veröffentlichen... | VS |
| Properties | Eigenschaften | L |
| Refactor / Quick Actions and Refactorings | Umgestalten / Schnelle Aktionen und Refactorings | VS |
| Build / Rebuild / Clean | Erstellen / Neu erstellen / Bereinigen | VS |
| Add > New Item... / Existing Item... / New Folder | Hinzufügen > Neues Element... / Vorhandenes Element... / Neuer Ordner | L, VS |
| Rename / Remove / Delete | Umbenennen / Entfernen / Löschen | VS |

## More terms

| English | German | Source |
| --- | --- | --- |
| Show All Files | Alle Dateien anzeigen | L |
| Collapse All | Alle reduzieren | L |
| Sync with Active Document | Mit aktivem Dokument synchronisieren | L |
| Preview Selected Items | Ausgewählte Elemente in der Vorschau anzeigen | L |
| Dependencies | Abhängigkeiten | L |
| References / Project Reference... | Verweise / Projektverweis... | VS |
| Analyzers | Analysetools | VS |
| Packages / Package source | Pakete / Paketquelle | VS |
| Service Reference / Connected Service | Dienstverweis / Verbundener Dienst | VS |
| New Scaffolded Item... | Neues Gerüstelement... | VS |
| Existing Item As Link | Vorhandenes Element als Link | VS |
| Exclude From Project / Include In Project | Aus Projekt ausschließen / In Projekt einbeziehen | VS |
| Unload Project / Reload Project | Projekt entladen / Projekt erneut laden | VS |
| Edit Project File | Projektdatei bearbeiten | VS |
| Copy Full Path | Vollständigen Pfad kopieren | VS |
| Open in Terminal | Im Terminal öffnen | VS |
| Manage User Secrets | Geheime Benutzerschlüssel verwalten | VS |
| Sync Namespaces | Namespaces synchronisieren | VS |
| Code Cleanup | Codebereinigung | VS |
| Code Coverage | Code Coverage (window: "Code Coverage-Ergebnisse"; running text: Codeabdeckung) | L |
| Run Tests / Debug Tests | Tests ausführen / Tests debuggen | L, VS |
| Start Debugging / Start Without Debugging | Debuggen starten / Starten ohne Debuggen | VS |
| Debug (menu, page) | Debuggen | VS |
| Breakpoint | Haltepunkt | VS |
| Attach to Process | An den Prozess anhängen | VS |
| Launch profile | Startprofil | VS |
| Hot Reload | Hot Reload | VS |
| Target framework | Zielframework | L ("Ziel-Framework" in the Test-Explorer table; VS's properties page writes "Zielframework") |
| Assembly name / Default namespace | Assemblyname / Standardnamespace | VS |
| Project Properties pages Application / Build / Package / Debug | Anwendung / Build / Paket / Debuggen | VS |
| Build Action | Buildvorgang | VS |
| Copy to Output Directory: Do not copy / Copy always / Copy if newer | In Ausgabeverzeichnis kopieren: Nicht kopieren / Immer kopieren / Kopieren, wenn neuer | VS |
| Custom Tool | Benutzerdefiniertes Tool | VS |
| Central Package Management | Zentrale Paketverwaltung | VS (NuGet docs) |
| Vulnerable / Deprecated | Sicherheitsrisiko / Veraltet | VS |
| Error / Warning / Message | Fehler / Warnung / Meldung | VS |
| Code / Description / File / Line (Error List columns) | Code / Beschreibung / Datei / Zeile | VS |
| Options / Projects and Solutions / General / Build and Run | Optionen / Projekte und Projektmappen / Allgemein / Erstellen und Ausführen | VS |
| Item template / Project template | Elementvorlage / Projektvorlage | VS |
| Restore (NuGet) | Wiederherstellen | VS |
| Migration (EF) | Migration | VS |
| Common Language Runtime Exceptions | Common Language Runtime-Ausnahmen | L |
| Thrown / user-unhandled | Ausgelöst / vom Benutzer nicht behandelt | L |
| Extract Method / Extract Interface / Change Signature | Methode extrahieren / Schnittstelle extrahieren / Signatur ändern | VS |
| Resource file | Ressourcendatei | VS |
| Command Palette | Befehlspalette | VSC |
| Workspace | Arbeitsbereich | VSC |
| Settings | Einstellungen | VSC |
| Side Bar / Activity Bar / Status Bar / Panel | Seitenleiste / Aktivitätsleiste / Statusleiste / Panel | VSC |
| Output / Problems / Terminal | Ausgabe / Probleme / Terminal | VSC |
| Extension | Erweiterung | VSC |
| Reload Window | Fenster neu laden | VSC |

## Doubts for the review

- "Include In Project": VS writes "In Projekt einbeziehen"? (used here) or "Zu Projekt hinzufügen"?
- Key collisions: one English key is one German text, so "Build" is both the verb (context menu: "Erstellen") and the properties page ("Build"); the menu's command has its own key (`command....build.title`: "Erstellen"), the bundle's `Build` (page name and labels) is "Build".
- "Updates" tab stays "Updates" (as in VS's German NuGet manager).
- Refactorings from memory, not looked up: Pull Members Up / Push Members Down "Member nach oben ziehen" / "Member nach unten verschieben", Extract Superclass "Basisklasse extrahieren", Use Base Type Where Possible "Nach Möglichkeit Basistyp verwenden".
- Scaffolding: "Gerüstelement" is VS's; the tool itself is "Gerüstgenerator", the act "Gerüstbau" (made up from it).
- Debugger: Break When Thrown "Bei Auslösung unterbrechen", Continue When Unhandled in User Code "Fortsetzen, wenn im Benutzercode nicht behandelt" (L writes "Fortfahren, wenn in Benutzercode nicht behandelt": which does the window say?).
- "Startup Profile" (several startup projects, `.slnLaunch`) and "Launch profile" (`launchSettings.json`) are both "Startprofil"; "Mehrfachstartprofil" would tell them apart.
- EF: Drop Database "Datenbank löschen", Bundle Migrations "Migrationen bündeln", Reverse Engineer "Reverse Engineering" (EF Core Power Tools' own word), "(initial)" "(Anfangszustand)".
- Publish: Self-contained "Eigenständig", Framework-dependent "Frameworkabhängig", Target runtime "Ziellaufzeit", Trim unused code "Nicht verwendeten Code kürzen"; container Registry "Containerregistrierung" in some strings, "Registry" in others; Image "Image".
- "Clear" is "Löschen", the same word as Delete; "Leeren" would keep them apart.
- Keys in prose: "Strg+F5", "Strg+." (German keyboard), but key bindings inside backticks stay as written (`Ctrl+[, S`).
- Sentences built from English fragments that German can't follow: "{0} {1}s, also in the Solution Explorer" ({1} a severity word) became "{0}: alle vom Typ „{1}“, ..."; the code should pass whole sentences there (as done for "{0} sets its own version").

## Added with 1.7–1.9 (2026-12-24), doubts for the review

- Error List context menu: Go To Location "Gehe zu Position" (like VS's "Gehe zu Definition"; does VS's German Error List say "Gehe zu Position" or "Zur Position wechseln"?), Show Error Help "Fehlerhilfe anzeigen", Copy "Kopieren".
- OpenAPI: OpenAPI Reference "OpenAPI-Verweis" (as Service Reference "Dienstverweis"; VS's German "Verbundene Dienste" page may write "OpenAPI-Dienstverweis"), View Generated Code "Generierten Code anzeigen", operation / schema "Operation" / "Schema".
- Configuration Manager: `<New...>` / `<Edit...>` / `<Empty>` "<Neu...>" / "<Bearbeiten...>" / "<Leer>"; Create new project configurations "Neue Projektkonfigurationen erstellen" (VS's check box, from memory).
- Azure publish: Subscription "Abonnement", Resource group "Ressourcengruppe", Zip deploy "ZIP-Bereitstellung" (or keep "Zip Deploy" as a product name?), Web Deploy unchanged, Site URL "Website-URL", slot "Slot", roles "Website-Mitwirkender" / "Mitwirkender" (Azure's German role names, from memory).
- Credential provider stays "Credential Provider" (a product name: Azure Artifacts Credential Provider); Sign In "Anmelden".
- "Fix It" (button that makes netcoredbg executable) "Beheben"; "Start Again" (dotnet watch) "Erneut starten"; Learn More "Weitere Informationen".
- "{0} operation added" with a count: "1 Operation hinzugefügt" / "3 Operationen hinzugefügt" (one key each, as in English).

## Added with 2.0's texts (2026-12-25), reviewed by the user 2026-12-25

All kept as listed, except the two marked "changed".

- VS Code's Secret Storage stays "Secret Storage" ("im Secret Storage von VS Code"): VS Code's German UI has no name for it that I know; "geheimer Speicher" would be the plain German.
- NuGet update kinds: Major / Minor / Patch "Hauptversion" / "Nebenversion" / "Patch"; Update Minor / Update Patch "Nebenversion aktualisieren" / "Patch aktualisieren"; "Major update: may have breaking changes" "Hauptversionsupdate: kann Breaking Changes enthalten".
- Fast up-to-date check "Schnelle Aktualitätsprüfung" (VS's German name from memory, not looked up).
- Recent Projects and Solutions "Zuletzt verwendete Projekte" (changed in the review: without "und Projektmappen", also in the setting's description, the empty list and the question for a missing entry); "Items shown in recently used lists" "In zuletzt verwendeten Listen angezeigte Elemente" (VS's Options > Environment > General, from memory); Pin to Top / Unpin "Oben anheften" / "Lösen"; Open recent "Zuletzt verwendete öffnen".
- Paste Special "Inhalte einfügen", Paste JSON/XML As Classes "JSON/XML als Klassen einfügen" (VS's Edit menu, from memory).
- global.json: pin "festlegen", No pin "Keine Festlegung", feature band "Featureband", Roll forward from {0} "Roll-Forward ab {0}".
- EF: Check Pending Model Changes "Ausstehende Modelländerungen prüfen", DbContext Info "DbContext-Informationen" (EF Core Power Tools have no German UI).
- Remove Unused References "Nicht verwendete Verweise entfernen" (VS's project menu), Keep "Beibehalten".
- Enable Windows Targeting "Windows-Targeting aktivieren" (EnableWindowsTargeting has no German name).
- Report Issue's "issue" on GitHub stays "Issue" ("Issue auf GitHub öffnen"), the menu entry is "Problem melden..."; home folder "Basisordner".
- Walkthrough: Getting Started "Erste Schritte" (VS Code's own), the Testing view "Ansicht „Testen“", the Delete key "Entfernen" (changed in the review, was "Entf"), Enter "Eingabe".
