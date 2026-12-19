// Endpoints Explorer fixture: minimal APIs (a route group and a chained group) and a controller
var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllers();
var app = builder.Build();

app.MapGet("/", () => "Hello World!");

var todos = app.MapGroup("/todos");
todos.MapGet("/", () => Todos.All);
todos.MapGet("/{id:int}", (int id) => Todos.All.FirstOrDefault(todo => todo.Id == id) is { } todo ? Results.Ok(todo) : Results.NotFound());
todos.MapPost("/", (Todo todo) => Results.Created($"/todos/{todo.Id}", todo));
todos.MapDelete("/{id:int}", (int id) => Results.NoContent());

// app.MapGet("/commented-out", () => "not an endpoint");
app.MapGroup("/api").MapPut("/settings/{name}", (string name) => Results.Ok(name));

app.MapControllers();
app.Run();

record Todo(int Id, string Title);

static class Todos
{
    public static readonly Todo[] All = [new(1, "Walk the dog"), new(2, "Water the plants")];
}
