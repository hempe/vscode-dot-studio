import * as fs from 'fs';
import * as path from 'path';
import { isBuildOutput, maskComments, scanEndpoints } from './endpointScanner';

// 1.5 review nit 18: every build rewrote obj/*.cs and so refreshed the Endpoints tree
describe('isBuildOutput', () => {
    it.each(['/s/Api/obj/Debug/net10.0/Api.AssemblyInfo.cs', '/s/Api/bin/Debug/x.cs', 'C:\\s\\Api\\OBJ\\Api.GlobalUsings.g.cs'])('%s: yes', file => {
        expect(isBuildOutput(file)).toBe(true);
    });
    it.each(['/s/Api/Controllers/TodoController.cs', '/s/Api/Api.csproj', '/s/objects/Item.cs', '/s/Api/Binders/X.cs'])('%s: no', file => {
        expect(isBuildOutput(file)).toBe(false);
    });
});

const fixture = path.join(__dirname, '../../__fixtures__/endpoints/TodoApi');
const read = (file: string) => fs.readFileSync(path.join(fixture, file), 'utf8');
const short = (source: string) => scanEndpoints(source).map(endpoint => `${endpoint.method} ${endpoint.route}`);

describe('maskComments', () => {
    it('blanks comments, keeps strings and every offset', () => {
        const source = 'a // x "y"\nb /* c\nd */ "// not" @"a""//b" e';
        const masked = maskComments(source);
        expect(masked.length).toBe(source.length);
        expect(masked).toBe('a         \nb     \n     "// not" @"a""//b" e');
    });
});

describe('scanEndpoints: minimal APIs', () => {
    it('finds MapGet/MapPost/MapPut/MapDelete/MapPatch with their lines (zero-based)', () => {
        const found = scanEndpoints('app.MapGet("/a", () => 1);\napp.MapPost("/b", () => 1);\n  app.MapPatch( "c", () => 1);');
        expect(found).toEqual([
            { method: 'GET', route: '/a', line: 0 },
            { method: 'POST', route: '/b', line: 1 },
            { method: 'PATCH', route: '/c', line: 2 },
        ]);
    });

    it('adds the prefixes of route groups, in variables and in chains', () => {
        expect(short([
            'var api = app.MapGroup("/api").WithTags("x");',
            'var todos = api.MapGroup("todos");',
            'todos.MapGet("/{id}", () => 1);',
            'app.MapGroup("/v2").RequireAuthorization().MapDelete("/x", () => 1);',
            'api.MapGet("", () => 1);',
        ].join('\n'))).toEqual(['GET /api/todos/{id}', 'DELETE /v2/x', 'GET /api']);
    });

    it('a call in a comment is not an endpoint', () => {
        expect(short('// app.MapGet("/no", () => 1);\n/* app.MapPost("/no") */')).toEqual([]);
    });

    it('the fixture\'s Program.cs', () => {
        expect(short(read('Program.cs'))).toEqual([
            'GET /', 'GET /todos/', 'GET /todos/{id:int}', 'POST /todos/', 'DELETE /todos/{id:int}', 'PUT /api/settings/{name}',
        ]);
    });
});

describe('scanEndpoints: controllers', () => {
    it('the fixture\'s controller: class route with [controller], verb templates, ~/ and [action]', () => {
        expect(short(read('Controllers/WeatherForecastController.cs'))).toEqual([
            'GET /api/WeatherForecast',
            'GET /api/WeatherForecast/{city}',
            'POST /api/WeatherForecast',
            'GET /health',
            'GET /api/WeatherForecast/Ping',
        ]);
    });

    it('a controller without a class route uses the action\'s own route; one without any route has none', () => {
        expect(short([
            'public class OrdersController : Controller {',
            '  [HttpGet("orders/{id}")] public IActionResult Get(int id) => Ok();',
            '  [HttpGet] public IActionResult Index() => View();',
            '  [AcceptVerbs("PUT", "PATCH", Route = "orders")] public IActionResult Both() => Ok();',
            '}',
        ].join('\n'))).toEqual(['GET /orders/{id}', 'PUT /orders', 'PATCH /orders']);
    });

    it('an attribute with brackets in it (typeof(Item[]), new[] { … }) keeps its action', () => {
        expect(short([
            '[Route("api/items")]',
            'public class ItemsController : ControllerBase {',
            '  [HttpGet("{id}")]',
            '  [ProducesResponseType(typeof(Item[]), 200)]',
            '  public IActionResult Get(int id) => Ok();',
            '  [HttpPost]',
            '  [Consumes("application/json", new[] { "text/json" })]',
            '  public IActionResult Post() => Ok();',
            '}',
        ].join('\n'))).toEqual(['GET /api/items/{id}', 'POST /api/items']);
    });

    it('the line of an action is its method\'s', () => {
        const [endpoint] = scanEndpoints('[Route("r")]\npublic class AController : ControllerBase\n{\n    [HttpGet]\n    public int Get() => 1;\n}');
        expect(endpoint).toEqual({ method: 'GET', route: '/r', line: 4 });
    });
});

describe('scanEndpoints: odd source', () => {
    it('comments and strings that do not end, raw strings and escaped quotes do not hide or invent endpoints', () => {
        // A /* in a raw string or after an escaped quote is text, not a comment that hides what follows
        expect(short('var s = """\n /* "quoted" \n""";\napp.MapGet("/after-raw", () => 1);')).toEqual(['GET /after-raw']);
        expect(short('var s = "a \\" /* b";\napp.MapGet("/after-escape", () => 1);')).toEqual(['GET /after-escape']);
        expect(short('app.MapGet("/before", () => 1);\n/* app.MapGet("/open-comment")')).toEqual(['GET /before']);
        expect(short('app.MapGet("/before", () => 1);\n// last line without a newline')).toEqual(['GET /before']);
        // A raw string that never closes runs to the end: a // in it stays
        expect(maskComments('x """ never // closed')).toBe('x """ never // closed');
        expect(maskComments('"no end')).toBe('"no end');
    });

    it('a chain over several lines keeps its group prefix', () => {
        expect(short('var api = app.MapGroup("/api");\napi\n    .MapGet("/a", () => 1);\napi.MapGroup("/v1")\n    .WithTags("x")\n    .MapPost("/b", () => 1);')).toEqual(['GET /api/a', 'POST /api/v1/b']);
    });

    it('a group route of "/" with an empty route is "/"', () => {
        expect(short('app.MapGroup("/").MapGet("", () => 1);')).toEqual(['GET /']);
    });
});

describe('scanEndpoints: controllers, the rest', () => {
    it('[NonAction] is skipped; a class route with a leading / and [Route] on an action; an abstract controller has none', () => {
        expect(short([
            '[Route("/api/[controller]")]',
            '[ApiController]',
            'public class Things : ControllerBase {',
            '  [NonAction] [HttpGet] public IActionResult Helper() => Ok();',
            '  [HttpGet] [Route("all")] [Route("every")] public IActionResult List() => Ok();',
            '  [HttpDelete("{id}")] public IActionResult Delete(int id) { var s = "}"; return Ok(); }',
            '}',
            'public abstract class BaseController : ControllerBase {',
            '  [HttpGet("base")] public IActionResult Base() => Ok();',
            '}',
        ].join('\n'))).toEqual(['GET /api/Things/all', 'GET /api/Things/every', 'DELETE /api/Things/{id}']);
    });

    it('AcceptVerbs without a Route uses the action\'s [Route]; unknown verbs are skipped', () => {
        expect(short([
            '[Route("r")]',
            'public class AController : ControllerBase {',
            '  [AcceptVerbs("GET", "PROPFIND")] [Route("x")] public IActionResult X() => Ok();',
            '}',
        ].join('\n'))).toEqual(['GET /r/x']);
    });
});
