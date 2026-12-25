# Connected Services

This page covers three kinds of service references:

- **WCF/SOAP service references**, like Visual Studio's "Add Service Reference" (WCF Web Service Reference provider). Visual Studio's WCF provider is a front end for `dotnet-svcutil`, and so is this one.
- **gRPC references**, like Visual Studio's "Add Connected Service > gRPC". gRPC references are `<Protobuf>` items, which the Grpc.Tools package turns into C# code when the project builds.
- **OpenAPI references**, like Visual Studio's "Add Connected Service > OpenAPI". OpenAPI references are `<OpenApiReference>` items, which NSwag turns into a client when the project builds.

## WCF: add

Right-click a project > **Add** > **Service Reference...** (or its **Connected Services** folder > **Add Service Reference...**) > **WCF Web Service**:
1. The WSDL: a URL, or **Browse for WSDL File...**
2. The reference's name (its folder) and the namespace of the generated client.

The client is generated into `Connected Services/<Name>/` with Visual Studio's `ConnectedService.json`. The project gets the `WCFMetadata` item and the current `System.ServiceModel.Http` and `System.ServiceModel.Primitives` packages.

## WCF: update and remove

Right-click the reference's folder (in Connected Services):
- **Configure Service Reference...** opens Visual Studio's Configure WCF Web Service Reference dialog in an editor tab (see below).
- **Update Service Reference** generates the client again from its WSDL, for the project's current target framework. References Visual Studio made work too. Options such as `messageContract` are kept in `ConnectedService.json`, where Visual Studio keeps them, and so are the file's other entries (`GettingStartedDocument`), its byte order mark and its line ends.
- **Remove Service Reference** deletes the reference's folder after asking; the WCF packages stay.

## WCF: configure

Right-click the reference's folder > **Configure Service Reference...**. The tab shows the reference's settings as `ConnectedService.json` keeps them (or `dotnet-svcutil.params.json` for a reference made with the `dotnet-svcutil` command):

![Configure Service Reference: CatalogService, opened from the reference's menu under Shop.Web > Connected Services: the address https://catalog.contoso.com/CatalogService.svc?wsdl with Browse..., the namespace Shop.Web.CatalogService, the data type options (message contracts, List`1 and Dictionary`2 as collection types, types reused from all referenced assemblies), the client options (Public, no synchronous operations), Cancel and Finish](images/service-reference-config.png)

- **Service Endpoint**
  - **Address**: a URL of the service or its WSDL, or a WSDL file (**Browse...**). A file elsewhere is copied into the reference's folder, with the schemas it imports, as for Add; a file already in the folder is kept by its name. The previous WSDL file stays in the folder; delete it by hand if no longer needed.
  - **Namespace** of the generated code (`namespaceMappings` `*, <namespace>`; mappings for single target namespaces stay).
- **Data Type Options**
  - **Always generate message contracts** (`messageContract`).
  - **Collection type** and **Dictionary collection type** (`collectionTypes`): `System.Array` and `Dictionary<TKey,TValue>` by default.
    - **Offered:** the lists offer the types `dotnet-svcutil` (8.0.0) can use on modern .NET, those of the core library: `System.Array`, `List<T>`, `Collection<T>` and `ArrayList`; `Dictionary<TKey,TValue>` and `Hashtable`.
    - **Not offered:** Visual Studio also lists `LinkedList<T>`, `ObservableCollection<T>`, `BindingList<T>`, the sorted and the `System.Collections.Specialized` dictionaries, with which `dotnet-svcutil` stops ("No type could be loaded").
    - **A type the file names that is not in the lists** stays selected as an extra choice, so the file is not changed without being asked.
  - **Reuse types in referenced assemblies** (`typeReuseMode`): off (`None`), in **all** referenced assemblies (`All`; svcutil finds the project's references itself), or in the **specified** ones (`Specified`, the checked entries go into `references`).
    - **The list** shows the project's packages (`Id, {Id, Version}`, the form svcutil writes), its project references and entries the file lists already; the WCF client packages are left out. Nothing checked reuses nothing.
    - **Project references** are shown as their assembly in the project's build output, such as `bin/Debug/net10.0/Contracts.dll`, as Visual Studio writes them. A project file's path, as `dotnet-svcutil -r` writes it, is shown as that assembly.
    - **Building first:** with reuse on, **Finish builds the project first**, because `dotnet-svcutil` reads what it can reuse from the project's build output. It runs `dotnet build` (shown in the output **Shinobi .NET Studio: Service References**) when that output is missing or older than a source of the project or of a project it references. A build that fails stops Finish with its errors, and nothing is generated.
- **Client Options**
  - **Access level for generated classes**: Public, or Internal (`internalTypeAccess`).
  - **Generate Synchronous Operations** (`sync`): synchronous methods next to the task-based ones.

**Finish** generates the client again with `dotnet-svcutil`, exactly as Update does (for the project's current target framework, the WCF packages added when missing). Only when that succeeds does it write the new settings into the file.

- **When it fails:** the tab stays open, the files stay as they were and the output **Shinobi .NET Studio: Service References** shows why.
- **What is kept:** options the tab does not show (`serializerMode`, `wrapped`, `enableDataBinding`, `excludeTypes`, ...), the file's other entries (`GettingStartedDocument`), its byte order mark and its line ends. A WSDL file in a subfolder of the reference keeps its path there.
- **Like Visual Studio:** flags are written only when they are on, and the reference keeps its folder name.

## WCF: dotnet-svcutil

If `dotnet-svcutil` is missing, you are offered to install it:

- **for the repository**: into the repository's tool manifest `dotnet-tools.json`, created when there is none (at the root with the .NET 10 SDK, in `.config` with older ones), so the team gets the same version;
- or **globally**.

svcutil 8 needs .NET 9 or later.

## WCF: known issues

- Updating a reference Visual Studio made changes the generator version written into `Reference.cs` (svcutil 8.0.0 instead of Visual Studio's 2.0.2).
- svcutil can't read .NET Framework assembly references (`<Reference Include="System.ServiceModel" />`); remove them from projects ported from .NET Framework before updating a reference.

## gRPC

A gRPC reference is a `<Protobuf>` item in the project file, from which Grpc.Tools generates the C# code when the project builds.

### Add a gRPC service

Right-click a project > **Add** > **Service Reference...** (or its **Connected Services** node > **Add Service Reference...**) > **gRPC**:
1. The service description: **Browse for .proto File...**, or **Enter URL...** (the file is downloaded into the project's `Protos` folder; a file there with other content is replaced only after you confirm).
   - **The download** can be cancelled from its notification and gives up after 30 seconds.
   - **Refused:** an answer that is a web page (a sign-in page, say), empty or larger than 5 MB is refused and nothing changes, and so is a redirect from https to http.
   - **Credentials in the URL** (`https://user:password@...` or a token in the query) are sent but not shown in messages or the output. The project file keeps the URL as you entered it, as `dotnet-grpc` does.
2. What to generate: **Client**, **Server** or **Both**. Both comes first in web projects (`Microsoft.NET.Sdk.Web`), Client in the others, as with `dotnet-grpc`.

The project file gets the item `dotnet-grpc` writes, formatting kept:
- **A file in the project:** `<Protobuf Include="Protos\greet.proto" GrpcServices="Client" />`
- **A file outside it:** `<Protobuf Include="..\shared\greet.proto" GrpcServices="Client" Link="Protos\greet.proto" />` (the tree shows it in Protos)
- **From a URL:** the item with a `<SourceUrl>` child, which Update uses
- **Where it goes:** after the last `<Protobuf>` item that is in an ItemGroup without a Condition (and not in a Choose), so it counts for every target framework and configuration
- **Both** leaves `GrpcServices` out (Grpc.Tools' default)

A file the project references already is refused, and so is a second file with the same name from outside the project, or a download to `Protos\greet.proto` while a linked file is shown there (both would be shown as `Protos\greet.proto`).

If adding the packages fails (no network, say), the item stays in the project file and the error says so: add the same reference again once the package sources can be reached, and only the missing packages are added.

### gRPC packages

The packages a gRPC reference adds depend on what it generates:

| Generates | Packages |
|---|---|
| Client | `Google.Protobuf`, `Grpc.Net.ClientFactory` (in web projects `Grpc.AspNetCore.Server.ClientFactory`) and `Grpc.Tools` as a private development dependency |
| Server and Both | `Grpc.AspNetCore`, which brings the rest |

Each in its newest stable version on your package sources. Packages the project already references, or gets from one it references, are left alone. With Central Package Management the versions go into `Directory.Packages.props` (see [NuGet](nuget.md#central-package-management)).

The C# code is not written by the extension: Grpc.Tools generates it into `obj/` when the project builds.

#### Raising an older Google.Protobuf

When the project references an older `Google.Protobuf` than the new packages need (Grpc.AspNetCore 2.84.0 needs 3.35.1 or newer), restoring would fail with NU1605 (package downgrade). You are asked first:

- **Raise to 3.35.1** raises it to the lowest version they need before they are added.
- **When you keep your version**, the reference is added without its packages and the message says what to raise.

### gRPC services in the tree

Every `<Protobuf>` item of a project is a gRPC reference: Connected Services lists one node per `.proto` file with what it generates, e.g. `greet.proto (Client)` (`Both` when the item does not say: that is Grpc.Tools' default).

A project without a `Connected Services` folder gets the node anyway, at the top as in Visual Studio. References made by Visual Studio or `dotnet-grpc`, and those written by hand, show the same way. Double-click (or Enter) opens the `.proto` file.

### Update and remove a gRPC service

Right-click the reference in Connected Services:
- **Update gRPC Reference** (references added from a URL) downloads the file again from its `SourceUrl`, exactly as written in the project file (escapes such as `%2B` in a signed URL stay), and replaces the local copy only when the content changed. The code follows with the next build. The download is checked as for Add: a web page or an empty answer leaves the local file as it was.
- **Remove gRPC Reference** takes the `<Protobuf>` item out of the project file after asking. The `.proto` file and the packages stay, as with `dotnet-grpc remove`. A file that a wildcard (`Protos\*.proto`), an Include built from MSBuild properties (`$(ProtoDir)\greet.proto`) or a props file includes cannot be removed this way: the message says where it comes from.

![Adding a gRPC reference from a URL, then updating and removing it](images/grpc.gif)

## OpenAPI

An OpenAPI reference is an `<OpenApiReference>` item in the project file, from which NSwag generates a client when the project builds.

### Add an OpenAPI service

Right-click a project > **Add** > **Service Reference...** (or its **Connected Services** node > **Add Service Reference...**) > **OpenAPI**. An editor tab opens with the fields of Visual Studio's OpenAPI dialog:

- **OpenAPI document**: **From a URL** (the document is downloaded into the project's `OpenAPIs` folder) or **From a file** (**Browse...**; a file outside the project is linked into `OpenAPIs`, a file in it stays where it is). JSON and YAML, OpenAPI 3 and Swagger 2.
  - **The download** can be cancelled from its notification and gives up after 30 seconds.
  - **Refused:** an answer that is a web page (a sign-in page, say), empty, not an OpenAPI document or larger than 20 MB is refused and nothing changes, and so is a redirect from https to http.
  - **Credentials in the URL** are sent but not shown in messages or the output.
- **Namespace for the generated code**: the project's root namespace to start with, or, when the project has an OpenAPI reference already, that reference's namespace. NSwag writes its `ApiException` classes only into the first reference's client, so a client in another namespace does not compile (the same happens in Visual Studio) unless its options add `/AdditionalNamespaceUsages:<the first one's namespace>`. Empty leaves it to the project's `RootNamespace`.
- **Class name for the generated code**: empty gives NSwag's `<file name>Client` (`petstoreClient`); `{controller}Client` makes one class per tag of the document.
- **Code generation language**: C# (`NSwagCSharp`) or TypeScript (`NSwagTypeScript`).
- **Additional options for code generation**: NSwag's options, such as `/GenerateClientInterfaces:true` or `/JsonLibrary:SystemTextJson`.

![Add OpenAPI Reference: Shop.Web: From a URL, http://localhost:5280/openapi/catalog.json, namespace Shop.Web.Catalog, class name CatalogClient, language C#, the options empty, Cancel and Finish](images/openapi-add.png)

**Finish** writes the item Visual Studio writes, formatting kept, after the last `<OpenApiReference>` that is in an ItemGroup without a Condition (or in a new ItemGroup):

```xml
<OpenApiReference Include="OpenAPIs\petstore.json" CodeGenerator="NSwagCSharp" Namespace="Client.Pets" ClassName="PetsClient">
  <SourceUri>https://localhost:5001/swagger/v1/petstore.json</SourceUri>
</OpenApiReference>
```

A document the project references already is refused, and so is one that would be shown where another reference's document is (`OpenAPIs\petstore.json` twice). A different file of the same name in `OpenAPIs` is replaced only after you confirm.

If adding the packages fails (no network, say), the item stays and the error says so: add the same reference again once the package sources can be reached, and only the missing packages are added.

### OpenAPI packages

An OpenAPI reference adds:

- **`NSwag.ApiDescription.Client`**: a private development dependency; its build targets generate the client.
- **`Newtonsoft.Json`**: for the C# client with NSwag's default serializer. With `/JsonLibrary:SystemTextJson` or TypeScript it is not needed.

Each in its newest stable version on your package sources; packages the project has are left alone. With Central Package Management the versions go into `Directory.Packages.props` (see [NuGet](nuget.md#central-package-management)).

Visual Studio also adds `Microsoft.Extensions.ApiDescription.Client`. Microsoft deprecated that package and `dotnet openapi` in .NET 10: its 10.x versions warn `ASPDEPR001` at every build. NSwag's package brings the version of it that it needs (8.0.x, which does not warn), so it is not added here; references Visual Studio made keep it.

NSwag's build-time generation is what Visual Studio's OpenAPI references use, and it is maintained (14.8 in November 2026). Kiota, Microsoft's newer generator, is not offered: Visual Studio's Connected Services don't offer it either, and it has a VS Code extension of its own.

The client is not written by the extension: NSwag generates it into `obj/` when the project builds (`obj/petstoreClient.cs`, or the item's `OutputPath`).

### OpenAPI services in the tree

Every `<OpenApiReference>` item of a project is an OpenAPI reference: Connected Services lists one node per document, e.g. `petstore.json (OpenAPI)`, after the gRPC references.

A project without a `Connected Services` folder gets the node anyway, at the top as in Visual Studio. References made by Visual Studio (`<SourceUri>`) or `dotnet openapi` (`SourceUrl="..."`), and those written by hand, show the same way. Double-click (or Enter) opens the document.

### Update, configure and remove an OpenAPI service

![Shop.Web's Connected Services with catalog.json (OpenAPI) and its menu: Open, Update OpenAPI Reference, Configure OpenAPI Reference..., View Generated Code, Remove OpenAPI Reference](images/openapi-connected-services.png)

Right-click the reference in Connected Services:
- **Update OpenAPI Reference** (references added from a URL; Visual Studio's Refresh) downloads the document again from its `SourceUri` (or `SourceUrl`), exactly as written in the project file, and replaces the local copy only when the content changed.
  - **The message** says what changed in a JSON document: the operations (`POST /pets`) and schemas added, removed or changed. **Show Changes** opens VS Code's diff of the document before and after.
  - **The client** follows with the next build. A web page or an empty answer leaves the local file as it was.
- **Configure OpenAPI Reference...** (Visual Studio's Edit) opens the same tab with the reference's namespace, class name, language and options; the document is shown, not changed. **Finish** changes them in the project file where they are written (an attribute or a child element), removes those you empty, and adds a package the new settings need (`Newtonsoft.Json` when `/JsonLibrary:SystemTextJson` is taken out).
  - **The old client is deleted:** Finish also deletes the client generated with the old settings. NSwag's build target regenerates only when the document is newer than the client, so in Visual Studio a change of the settings is sometimes not seen until that file is deleted by hand.
- **View Generated Code** opens the client NSwag generated at the last build (read-only: the next build writes it again); before the first build it says to build first.
- **Remove OpenAPI Reference** takes the `<OpenApiReference>` item out of the project file after one question that says what goes. A document downloaded from a URL into the project is deleted (a file you added stays), and when it was the last OpenAPI reference, `NSwag.ApiDescription.Client` (and `Microsoft.Extensions.ApiDescription.Client`, when the project file has it) are removed. `Newtonsoft.Json` stays: your code may use it.

A reference that a wildcard (`OpenAPIs\*.json`) or a props file includes cannot be configured or removed this way: the message says to edit the project file.
