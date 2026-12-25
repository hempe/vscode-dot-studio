# .http files and Endpoints Explorer

Visual Studio's `.http` file editor and its Endpoints Explorer: send the requests of a `.http` file from the editor and see the response beside it, and list the endpoints of a web project to write requests for them.

The format is Visual Studio's (see Microsoft's [Use .http files](https://learn.microsoft.com/aspnet/core/test/http-files)), so a `.http` file the team uses in Visual Studio works the same here.

No other extension is needed; the REST Client extension (`humao.rest-client`) has a dialect of its own and is not needed for these files. With REST Client installed too, both put their links above each request. A message says so once per window and opens REST Client's page, where **Disable (Workspace)** turns it off for this workspace (**Don't Show Again** keeps the message away).

The `.http` support works in any folder, also without a solution or a C# extension: it loads when the first `.http` or `.rest` file opens.

![Shop.Api.http with a Send request link above each request; the response to GET /api/products/Apples (200 OK, headers, JSON body) in a tab beside it; Endpoints Explorer below the Solution Explorer lists Shop.Api's four endpoints](images/http-files.png)

## Sending a request

1. Open a `.http` (or `.rest`) file. A **Send request** link shows above each request.
2. Click it, or run **HTTP: Send Request** from the Command Palette for the request at the cursor.

The response opens in a read-only tab beside the editor (**Response &lt;file&gt;**, one per `.http` file, replaced by the next response):

```http
# GET http://localhost:5094/todos/
# 12 ms, 87 bytes
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8
Date: Sat, 19 Dec 2026 10:00:00 GMT

[
  {
    "id": 1,
    "title": "Walk the dog"
  }
]
```

The first two lines say what was sent and how long the answer took; then the status line, the headers and the body (JSON indented, a body that is not text as its size and type).

A request that gets no answer (the app is not running, a wrong port) shows why in the same tab (*No response: ECONNREFUSED* when nothing listens on the port).

How a request runs:

- **Progress:** a progress notification that can cancel it.
- **Redirects** are followed, and **compressed bodies** (gzip, deflate, br) unpacked.
- **Timeout:** a request waits 100 seconds at most for its answer.
- **Size:** a body larger than 64 MB (as it comes or unpacked) is cut there, and the tab says so (*Response larger than 64 MB, cut*).

A request to `https://localhost` (or `127.0.0.1`) accepts the ASP.NET Core development certificate also where Node does not trust it (Linux); other HTTPS addresses need a trusted certificate.

## The file format

The syntax is Visual Studio's:

| Syntax | Meaning |
|---|---|
| `GET https://localhost:7220/weatherforecast HTTP/1.1` | A request: the method (GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS, TRACE, CONNECT; GET when left out), the URL, optionally the HTTP version |
| `Content-Type: application/json` | Headers, on the lines right after the request line |
| an empty line, then text | The body |
| `###` | Separates requests |
| `#` or `//` at the start of a line | A comment (also inside a body: Visual Studio's generated `//Todo` is not sent) |
| `@name=value` | A variable, used as `{{name}}` in the requests below it; its value can use other variables, and the same name again: `@host={{host}}/api` builds on the `host` defined above it (or the environment's) |
| `# @name login` | Names the next request, for request variables |
| `{{login.response.body.$.token}}` | A request variable: a value from the last response (or request) of the request named `login`: `body.*` the whole body, `body.$.a.b[0]` a JSONPath, `body./a/b` an XPath, `headers.Location` a header (any case). Send `login` first |
| `{{$randomInt [min max]}}` | A random whole number, max excluded |
| `{{$datetime [format] [offset]}}`, `{{$localDatetime …}}` | The time in UTC or local time; format `rfc1123`, `iso8601` (the default) or a .NET format in quotes (`"dd-MM-yyyy"`); offset a number and `ms`, `s`, `m`, `h`, `d`, `w`, `M` or `y` (`-1 d`) |
| `{{$timestamp [offset]}}` | Seconds since 1970 (UTC) |
| `{{$guid}}` | A new GUID |
| `{{$processEnv NAME}}` | An environment variable of VS Code's process |
| `{{$dotenv NAME}}` | A value from the `.env` file in the project's folder (the nearest folder above the `.http` file with a project file) |

Not part of Visual Studio's format, so not supported here either: a request line over several lines, a file as body, GraphQL, cURL, prompt variables.

A variable that has no value stops the request with a message naming it; the editor underlines a `{{variable}}` that is defined neither in the file (above it) nor in any environment, as Visual Studio warns about it.

## Environments

Variables that differ between environments go in `http-client.env.json`, in the `.http` file's folder or a folder above it (the nearest one is used):

```json
{
  "$shared": { "HostAddress": "https://localhost:7293" },
  "dev": { "username": "dev1user" },
  "staging": { "username": "staginguser", "HostAddress": "https://staging.contoso.com" }
}
```

The environment shows in the status bar while a `.http` file is open (the first one of the file until you choose). Click it, or run **HTTP: Select Environment**, to choose another or **No environment**. The choice is kept per workspace.

Which value wins: `$shared` holds the defaults of every environment; an environment's own value wins over it, and a variable defined in the `.http` file wins over both.

Values only for you go in `http-client.env.json.user` next to it (same layout; its values win over the shared file's). Don't commit it.

Secrets: a value `{ "provider": "AspnetUserSecrets", "secretName": "config:ApiKeyDev" }` reads the user secret of the project in the environment file's folder (its `UserSecretsId`; set it with `dotnet user-secrets set`).

Visual Studio's other providers, `AzureKeyVault` and `Encrypted` (Windows DPAPI), are not supported yet: using such a variable says so; put the value in `http-client.env.json.user` instead.

## Endpoints Explorer

**Endpoints Explorer** lists the web projects (`Microsoft.NET.Sdk.Web`) of the solution, or of the workspace without one, each with its endpoints: the route and the HTTP method. Click an endpoint to open its code.

It is a view below the Solution Explorer (collapsed at first; it shows in workspaces with .NET projects). It goes wherever `shinobi.solutionExplorer.location` puts the Solution Explorer (left side bar, secondary side bar or VS Code's Explorer).

To open it from anywhere (Visual Studio: View > Other Windows > Endpoints Explorer), run **Endpoints Explorer: Focus on Endpoints Explorer View** from the Command Palette (Ctrl+Shift+P, type `endpoints`), or **View: Open View...** > Endpoints Explorer.

### Generate Request

Right-click an endpoint > **Generate Request** (or the **+** on its row) writes a request for it into `<project>.http` in the project's folder, as Visual Studio does.

The file is created when it doesn't exist. It starts with `@<project>_HostAddress = ` and the first URL of the project's first launch profile (`Properties/launchSettings.json`; `http://localhost:5000` without one), unless an environment defines that variable. The variable is named as the web templates name it: `@My.Api_HostAddress` for `My.Api`, other characters than letters, digits and dots become `_`.

The request:

```http
@id=0
GET {{TodoApi_HostAddress}}/todos/{{id}}
Accept: application/json

###
```

- **Route parameters** become variables above it (`0` for a number constraint like `{id:int}`, `string` otherwise).
- **A POST, PUT or PATCH** gets `Content-Type: application/json` and a JSON body to fill in.
- **A `<project>.http` that is open** gets the request in the editor (unsaved changes stay; a file without them is saved).

The file opens with the cursor on the new request. Start the project (F5 or Ctrl+F5) and click **Send request**.

### How endpoints are found

The project's C# files are read (without bin and obj), not compiled, so the list is there at once and without the C# language server. The list follows changes of `.cs` and project files; the refresh button in the view's title reads them again.

- **Found:** minimal APIs (`app.MapGet("/x", …)`, `MapPost`, `MapPut`, `MapDelete`, `MapPatch`, with the prefixes of `MapGroup` in a variable or a chain in the same file) and controllers (`[Route]` on the class with `[controller]` and `[action]`, `[HttpGet("…")]` and the other verbs, `[AcceptVerbs]`, `~/` routes).
- **Not found:** routes built from constants or string concatenation, groups handed to another method, conventional routes (`MapControllerRoute`), endpoints of class libraries. Visual Studio finds some of these by running the app.

## Differences from Visual Studio

What works differently from Visual Studio's `.http` editor:

- No **Debug** link next to Send request (Visual Studio starts the debugger for it); start the project with F5 and send the request.
- The response is a text tab, not Visual Studio's pane with Body/Headers/Raw tabs.
- `HTTP/2` and `HTTP/3` in a request line are accepted, but the request goes as HTTP/1.1.
- No completion of variable names yet.
