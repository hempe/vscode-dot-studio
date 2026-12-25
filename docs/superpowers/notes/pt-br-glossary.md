# Brazilian Portuguese glossary (pt-br)

The terms `package.nls.pt-br.json` and `l10n/bundle.l10n.pt-br.json` use, so a native speaker can review the translation quickly. Visual Studio's own Brazilian Portuguese UI wins; VS Code's Brazilian Portuguese language pack (MS-CEINTL.vscode-language-pack-pt-BR) for VS Code's own parts (palette, settings, side bar). Code words stay English (`override`, `abstract`, `VersionOverride`, type, file and setting names, `dotnet` commands, MSBuild properties, configuration names Debug/Release). Placeholders `{0}` unchanged; "..." stays "..." (Visual Studio's menus write "Adicionar...", three dots), "…" stays "…". Address: impersonal and imperative as Visual Studio does ("Selecione...", "Deseja excluir...?"); "você" only where a sentence needs a subject. Menu commands in title case as Visual Studio's pt-br menus ("Mostrar Todos os Arquivos"), running text in sentence case.

Sources:
- **L** a page of Microsoft Learn in pt-br, read for this list (2026-12-24): [Gerenciador de Soluções](https://learn.microsoft.com/pt-br/visualstudio/ide/use-solution-explorer?view=vs-2022), [Gerenciador de Testes](https://learn.microsoft.com/pt-br/visualstudio/test/run-unit-tests-with-test-explorer?view=vs-2022), [Configurações de Exceção](https://learn.microsoft.com/pt-br/visualstudio/debugger/managing-exceptions-with-the-debugger?view=vs-2022), [Gerenciador de Pacotes do NuGet](https://learn.microsoft.com/pt-br/nuget/consume-packages/install-use-packages-visual-studio), [Lista de Erros](https://learn.microsoft.com/pt-br/visualstudio/ide/reference/error-list-window?view=vs-2022), [Serviços Conectados](https://learn.microsoft.com/pt-br/visualstudio/azure/overview-connected-services?view=vs-2022), [Publicar](https://learn.microsoft.com/pt-br/visualstudio/deployment/quickstart-deploy-aspnet-web-app?view=vs-2022), [Propriedades](https://learn.microsoft.com/pt-br/visualstudio/ide/managing-project-and-solution-properties?view=vs-2022), [Refatorações de extração](https://learn.microsoft.com/pt-br/visualstudio/ide/reference/extract-method?view=vs-2022), [Alterar Assinatura](https://learn.microsoft.com/pt-br/visualstudio/ide/reference/change-method-signature?view=vs-2022), [Anexar ao Processo](https://learn.microsoft.com/pt-br/visualstudio/debugger/attach-to-running-processes-with-the-visual-studio-debugger?view=vs-2022), [Recarga Dinâmica](https://learn.microsoft.com/pt-br/visualstudio/debugger/hot-reload?view=vs-2022)
- **VS** Visual Studio's pt-br UI as known (menus and dialogs of VS 2022), not looked up again: please check these first
- **VSC** VS Code's pt-br language pack

## The 20 most important

| English | Brazilian Portuguese | Source |
| --- | --- | --- |
| Solution Explorer | Gerenciador de Soluções | L |
| Solution | Solução | L |
| Solution Folder / New Solution Folder | Pasta de Soluções / Nova Pasta de Soluções | VS |
| Project | Projeto | L |
| Set as Startup Project / Startup Project | Definir como Projeto de Inicialização / Projeto de Inicialização | VS (L: "Definir Projetos de Inicialização") |
| Configuration Manager | Gerenciador de Configurações | VS (L leaves "Configuration Manager" English in running text) |
| Manage NuGet Packages... | Gerenciar Pacotes do NuGet... | L, VS |
| NuGet Package Manager | Gerenciador de Pacotes do NuGet | L |
| Browse / Installed / Updates / Consolidate | Procurar / Instalado / Atualizações / Consolidar | L |
| Include prerelease | Incluir pré-lançamento | L |
| Error List | Lista de Erros | L |
| Exception Settings | Configurações de Exceção | L |
| Connected Services | Serviços Conectados | L |
| Test Explorer | Gerenciador de Testes | L |
| Publish... | Publicar... | L |
| Properties | Propriedades | L |
| Refactor / Quick Actions and Refactorings | Refatorar / Ações Rápidas e Refatorações | L |
| Build / Rebuild / Clean | Compilar / Recompilar / Limpar | VS |
| Add > New Item... / Existing Item... / New Folder | Adicionar > Novo Item... / Item Existente... / Nova Pasta | L, VS |
| Rename / Remove / Delete | Renomear / Remover / Excluir | VS |

## More terms

| English | Brazilian Portuguese | Source |
| --- | --- | --- |
| Show All Files | Mostrar Todos os Arquivos | L |
| Collapse All | Recolher Tudo | L |
| Sync with Active Document | Sincronizar com Documento Ativo | L |
| Preview Selected Items | Visualizar Itens Selecionados | L |
| Dependencies | Dependências | L |
| Analyzers / Frameworks / Packages / Projects / Assemblies (Dependencies' nodes) | Analisadores / Estruturas / Pacotes / Projetos / Assemblies | VS |
| References / Project Reference... | Referências / Referência de Projeto... | VS |
| Package source | Origem do pacote | L |
| Service Reference / Connected Service | Referência de Serviço / Serviço Conectado | L, VS |
| New Scaffolded Item... | Novo Item com Scaffold... | VS |
| Existing Item As Link | Item Existente como Link | VS |
| Exclude From Project / Include In Project | Excluir do Projeto / Incluir no Projeto | VS |
| Unload Project / Reload Project | Descarregar Projeto / Recarregar Projeto | VS |
| Edit Project File | Editar Arquivo de Projeto | VS |
| Copy Full Path | Copiar Caminho Completo | VS |
| Open in Terminal | Abrir no Terminal | VS |
| Manage User Secrets | Gerenciar Segredos do Usuário | VS |
| Sync Namespaces | Sincronizar Namespaces | VS |
| Code Cleanup | Limpeza de Código | VS |
| Code Coverage | Cobertura de Código | L |
| Run Tests / Debug Tests | Executar Testes / Depurar Testes | L, VS |
| Start Debugging / Start Without Debugging | Iniciar Depuração / Iniciar Sem Depuração | VS |
| Debug (menu, page) | Depurar | VS |
| Breakpoint | Ponto de interrupção | L |
| Attach to Process... | Anexar ao Processo... | L |
| Launch profile | Perfil de inicialização | VS |
| Hot Reload | Recarga Dinâmica | L |
| Target framework | Estrutura de destino | VS |
| Assembly name / Default namespace | Nome do assembly / Namespace padrão | VS |
| Project Properties pages Application / Build / Package / Debug | Aplicativo / Build / Pacote / Depurar | L, VS |
| Build Action | Ação de Build | VS |
| Copy to Output Directory: Do not copy / Copy always / Copy if newer | Copiar para Diretório de Saída: Não copiar / Copiar sempre / Copiar se for mais novo | VS |
| Custom Tool | Ferramenta Personalizada | VS |
| Central Package Management | Gerenciamento Central de Pacotes | VS (NuGet docs) |
| Vulnerable / Deprecated | Vulnerável / Preterido | VS |
| Error / Warning / Message | Erro / Aviso / Mensagem | L |
| Code / Description / File / Line (Error List columns) | Código / Descrição / Arquivo / Linha | VS |
| Options / Projects and Solutions / General / Build and Run | Opções / Projetos e Soluções / Geral / Compilar e Executar | L, VS |
| Item template / Project template | Modelo de item / Modelo de projeto | VS |
| Restore (NuGet) | Restaurar | L |
| Migration (EF) | Migração | VS |
| Common Language Runtime Exceptions | Exceções do Common Language Runtime | L |
| Thrown / user-unhandled | Gerada / sem tratamento pelo usuário | L |
| Extract Method / Extract Interface / Change Signature | Extrair Método / Extrair Interface / Alterar Assinatura | L |
| Extract Local Function / Extract Base Class | Extrair Função Local / Extrair Classe Base | L |
| Resource file | Arquivo de recursos | L |
| Publish profile / Publish wizard | Perfil de publicação / Assistente de Publicação | L |
| Container registry | Registro de contêiner | L |
| Endpoints Explorer | Gerenciador de Pontos de Extremidade | VS (L: "pontos de extremidade") |
| Command Palette | Paleta de Comandos | VSC |
| Workspace | workspace | VSC |
| Settings | Configurações | VSC |
| Side Bar / Secondary Side Bar / Activity Bar / Status Bar / Panel | Barra Lateral / Barra Lateral Secundária / Barra de Atividades / Barra de Status / Painel | VSC |
| Explorer (VS Code's) | Explorador | VSC |
| Output / Problems / Terminal / Debug Console | Saída / Problemas / Terminal / Console de Depuração | VSC |
| Run and Debug | Executar e Depurar | VSC |
| Extension | Extensão | VSC |
| Reload Window | Recarregar Janela | VSC |

## Doubts for the review

- "Configuration Manager": Microsoft Learn's pt-br pages leave it English in running text; VS's pt-br menu says "Gerenciador de Configurações..."? (used here).
- Key collisions: one English key is one text, so "Build" is both the verb (context menu: "Compilar") and the properties page ("Build"); the menu's command has its own key (`command....build.title`: "Compilar"), the bundle's `Build` (page name and labels) is "Build".
- "Clean" is "Limpar" and "Clear" is "Limpar" too (VS uses both); a reader cannot tell them apart where both are near.
- Refactorings from memory, not looked up: Pull Members Up / Push Members Down "Efetuar Pull de Membros para Cima" / "Efetuar Push de Membros para Baixo" (Microsoft's pt-br writes "efetuar pull/push" for Git; "Puxar"/"Empurrar" would read more natural), Extract Superclass "Extrair Superclasse", Use Base Type Where Possible "Usar Tipo Base Quando Possível", Move Type to Namespace "Mover Tipo para Namespace", Extract Members to Partial Class "Extrair Membros para Classe Parcial".
- Scaffolding: "Novo Item com Scaffold..." is VS 2022's (older ones said "Novo Item Gerado por Scaffolding..."); the tool is "scaffolding" in running text.
- Debugger: Break When Thrown "Interromper Quando Gerada", Continue When Unhandled in User Code "Continuar Quando Não Tratada no Código do Usuário": which does the window say?
- "Startup Profile" (several startup projects, `.slnLaunch`) and "Launch profile" (`launchSettings.json`) are both "Perfil de inicialização" in VS's pt-br; "Perfil de Inicialização Múltipla" would tell them apart where needed.
- EF: Drop Database "Remover Banco de Dados", Bundle Migrations "Empacotar Migrações", Reverse Engineer "Engenharia Reversa" (EF Core Power Tools' own word), "(initial)" "(inicial)".
- Publish: Self-contained "Autocontido", Framework-dependent "Dependente de estrutura", Target runtime "Runtime de destino", Trim unused code "Cortar código não utilizado"; Image "Imagem".
- "Frameworks" under Dependencies: VS's pt-br tree says "Estruturas"; the .NET docs often keep "Frameworks".
- EF migrations bundle: "pacote" collides with NuGet's "Pacote" ("Create Bundle" is "Criar Pacote de Migrações"); leaving "bundle" English would keep them apart.
- "Tag" (container image tag, XML tag) is "marca", as Microsoft's pt-br docs write it; developers may expect "tag".
- "Registry" alone (Publish) is "Registro": could be read as the Windows registry; "Registro de contêiner" is clearer where there is room.
- MVC "Views" / "Razor View": "Exibições" / "Exibição Razor" (VS's scaffolding dialog may say "Modos de exibição").
- The Options category "Test" is "Teste"; "Verbosity" is "Nível de detalhes"; "severity" is "gravidade" (Error List column); "Connection string" is "cadeia de conexão".
- "Track Active Item in Solution Explorer" is "Acompanhar Item Ativo no Gerenciador de Soluções" (from memory of VS's Options).
- "Trim unused code" / "Trimmed": "Cortar código não utilizado" / "Cortado"; the .NET pt-br docs may say "corte" or keep "trimming".
- Sentences built from English fragments: "{0} {1}s, also in the Solution Explorer" ({1} a severity word) became `{0}: todos do tipo "{1}", também no Gerenciador de Soluções`, as in German.
- Keys in prose: "Ctrl+F5", "Ctrl+." stay as written (the Brazilian keyboard says Ctrl).

## Added with 1.7–1.9 (2026-12-24), doubts for the review

- Error List context menu: Go To Location "Ir para Local", Show Error Help "Mostrar Ajuda do Erro", Copy "Copiar" (from memory of VS's pt-br Error List).
- OpenAPI: OpenAPI Reference "Referência de OpenAPI" (as "Referência de Serviço"), View Generated Code "Exibir Código Gerado", operation / schema "operação" / "esquema", tag "marca" (as for container tags above).
- Configuration Manager: `<New...>` / `<Edit...>` / `<Empty>` "<Novo...>" / "<Editar...>" / "<Vazio>"; Create new project configurations "Criar novas configurações de projeto" (VS's check box, from memory).
- Azure publish: App Service "Serviço de Aplicativo do Azure" (Azure's pt-br product name; developers may expect "Azure App Service"), App "Aplicativo", Subscription "Assinatura", Resource group "Grupo de recursos", deploy "implantar", Zip deploy "Implantação zip", Web Deploy unchanged, slot "slot", roles "Colaborador do Site" / "Colaborador" (from memory), Azure CLI "CLI do Azure", Azure portal "portal do Azure".
- Sign in "Entrar", signed in "Conectado" (Microsoft's pt-br); credential provider "provedor de credenciais" in running text, the product "Azure Artifacts Credential Provider" stays English.
- Fix It "Corrigir"; Start Again "Iniciar Novamente"; Learn More "Saiba Mais"; Browser "Navegador".
- Language of code generation and of templates: "linguagem" (programming language), not "idioma".

## Added with 2.0 (2026-12-25), doubts for the review

- VS Code's Secret Storage: "Secret Storage do VS Code" (kept as a name; VS Code's UI has no pt-BR word for it, "armazenamento de segredos" would also do).
- NuGet update badges Major / Minor / Patch: "Principal" / "Secundária" / "Patch"; Update Minor / Update Patch "Atualizar Secundárias" / "Atualizar Patches".
- SDK pinning (global.json): pin "fixar", No pin "Sem fixação", feature band "banda de recursos" (Microsoft's pt-br docs may keep "feature band"), Roll forward "Avançar"; `rollForward` stays code.
- Recent Projects and Solutions "Projetos e Soluções Recentes", Pin to Top "Fixar na Parte Superior", Unpin "Desafixar", Items shown in recently used lists "Itens mostrados em listas usadas recentemente" (VS's Options, from memory).
- Paste Special / Paste JSON As Classes "Colar Especial" / "Colar JSON como Classes" (VS's Edit menu, from memory).
- Remove Unused References "Remover Referências Não Utilizadas", Check Pending Model Changes "Verificar Alterações de Modelo Pendentes", DbContext Info "Informações do DbContext".
- Fast up-to-date check "Verificação rápida de atualização"; Enable Windows Targeting "Habilitar Windows Targeting" (named after the MSBuild property, half English).
- Report Issue: issue "problema" (as VS Code's "Relatar Problema"), home folder "pasta pessoal", Getting Started "Introdução" (VS Code's walkthrough word), the Testing view "modo de exibição Teste".
