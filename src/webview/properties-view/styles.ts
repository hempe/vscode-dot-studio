// Shared by the project Properties tab and the file Properties tab
// The tab's own look on top of the form shell (TemplateWizardWebview): Visual Studio's project designer, pages in a
// list on the left, groups as headed sections, label left and field right, in VS Code's theme colours
export const CSS = `
.pp-header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 20px; margin: 16px 0 4px; }
.pp-header h1 { margin: 0; }
.pp-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; color: var(--vscode-descriptionForeground); }
.pp-meta .pp-select { min-width: 140px; }
.pp-evaluation { margin: 4px 0 12px; color: var(--vscode-descriptionForeground); }
.pp-evaluation.failed { color: var(--vscode-errorForeground); }
.pp-layout { display: grid; grid-template-columns: 170px minmax(0, 1fr); gap: 24px; align-items: start; margin-top: 12px; }
.pp-tabs { display: flex; flex-direction: column; position: sticky; top: 8px; border-right: 1px solid var(--vscode-panel-border); padding-right: 8px; }
.pp-tabs [role=tab] { text-align: left; padding: 6px 12px; border: none; border-left: 2px solid transparent; background: none; color: inherit; font: inherit; cursor: pointer; }
.pp-tabs [role=tab]:hover { background: var(--vscode-list-hoverBackground); }
.pp-tabs [role=tab][aria-selected=true] { border-left-color: var(--vscode-focusBorder); background: var(--vscode-list-inactiveSelectionBackground); color: var(--vscode-list-inactiveSelectionForeground, inherit); font-weight: 600; }
.pp-tabs [role=tab]:focus-visible, [role=option]:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
[role=tabpanel]:focus-visible { outline: none; }
.pp-group { margin-bottom: 20px; }
.pp-group h2, .pp-profile h3 { font-size: 1.1em; font-weight: 600; margin: 4px 0 4px; padding-bottom: 4px; border-bottom: 1px solid var(--vscode-settings-headerBorder, var(--vscode-panel-border)); }
.pp-profile h3 { font-size: 1em; }
.pp-field { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 4px 16px; padding: 8px 0; }
.pp-label label { font-weight: 600; }
.pp-tag { display: block; font-family: var(--vscode-editor-font-family); font-size: 0.85em; color: var(--vscode-descriptionForeground); margin-top: 2px; }
.pp-control { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.pp-control input[type=text], .pp-control textarea { flex: 1 1 260px; min-width: 0; max-width: 520px; }
.pp-control textarea { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, transparent); border-radius: 2px; padding: 4px 6px; font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size, inherit); resize: vertical; }
.pp-control textarea:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
.pp-control input[readonly] { color: var(--vscode-disabledForeground); }
.pp-select { width: 220px; }
.pp-badge { font-size: 0.8em; padding: 1px 7px; border-radius: 9px; border: 1px solid var(--vscode-panel-border); white-space: nowrap; color: var(--vscode-descriptionForeground); }
.pp-badge.origin-declared { background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); border-color: transparent; }
.pp-badge.origin-overridden, .pp-badge.origin-conditioned { border-color: var(--vscode-editorWarning-foreground, var(--vscode-panel-border)); }
.pp-description, .pp-note, .pp-hint { font-size: 0.9em; line-height: 1.4; margin-top: 4px; }
.pp-description { color: var(--vscode-descriptionForeground); }
.pp-hint { color: var(--vscode-descriptionForeground); }
.pp-note code, .pp-description code { font-family: var(--vscode-editor-font-family); }
.pp-body .error { margin: 6px 0 0; }
button.link { background: none; border: none; padding: 0; font: inherit; white-space: nowrap; color: var(--vscode-textLink-foreground); cursor: pointer; }
button.link:hover { text-decoration: underline; color: var(--vscode-textLink-activeForeground, var(--vscode-textLink-foreground)); }
button.link:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
.pp-profiles { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 20px; align-items: start; }
.pp-profile-list { list-style: none; margin: 0; padding: 2px; border: 1px solid var(--vscode-panel-border); min-height: 60px; }
.pp-profile-list [role=option] { padding: 4px 8px; cursor: pointer; }
.pp-profile-list [role=option]:hover { background: var(--vscode-list-hoverBackground); }
.pp-profile-list [role=option][aria-selected=true] { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
.pp-profile-list .error { margin: 4px 0 0; }
.pp-name-edit { padding: 4px; }
.pp-name-edit input { width: 100%; }
.pp-confirm { align-items: center; }
.pp-profile .pp-field { grid-template-columns: 180px minmax(0, 1fr); }
/* A narrow tab (a small screen, the editor split): the profile list above the profile, then each label above its control, as Visual
   Studio's property pages do; the controls ran out of their column */
@media (max-width: 900px) {
    .pp-profiles { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 640px) {
    .pp-field, .pp-profile .pp-field { grid-template-columns: minmax(0, 1fr); }
}
`;
