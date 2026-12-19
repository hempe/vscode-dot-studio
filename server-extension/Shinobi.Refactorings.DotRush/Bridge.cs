using System.Collections.Concurrent;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CodeRefactorings;

// The handler sources say `using Microsoft.CodeAnalysis.Extensions;` (the server's handler API, not in DotRush)
namespace Microsoft.CodeAnalysis.Extensions { internal static class Placeholder { } }

namespace Shinobi.Refactorings
{
    /// <summary>
    /// PROTOTYPE. A code refactoring provider DotRush instantiates from `dotrush.roslyn.analyzerAssemblies`. It offers nothing in the
    /// lightbulb; it keeps the Workspace of the documents DotRush asks it about and, from its first instance on, listens on a Unix socket
    /// (`$TMPDIR/shinobi-dotrush-&lt;pid&gt;.sock`) for one JSON line per request:
    /// <c>{"handler":"Shinobi.Refactorings.ExtractInterfaceInfoHandler","file":"/abs/File.cs","message":{...}}</c>, answered with one line:
    /// the handler's reply (<c>{"value":...,"refusal":...,"error":...}</c>, as through Microsoft's server), or <c>{"hello":...}</c> for
    /// <c>{"hello":true}</c> (the solution and whether a workspace was seen yet).
    /// </summary>
    [ExportCodeRefactoringProvider(LanguageNames.CSharp, Name = "Shinobi.Bridge")]
    public sealed class ShinobiBridgeProvider : CodeRefactoringProvider
    {
        private static Workspace? workspace;
        private static int started;
        private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

        public ShinobiBridgeProvider()
        {
            if (Interlocked.Exchange(ref started, 1) == 0)
            {
                _ = Task.Run(ListenAsync);
            }
        }

        public override Task ComputeRefactoringsAsync(CodeRefactoringContext context)
        {
            workspace = context.Document.Project.Solution.Workspace;
            return Task.CompletedTask;
        }

        public static string SocketPath => Path.Combine(Path.GetTempPath(), $"shinobi-dotrush-{Environment.ProcessId}.sock");

        private static async Task ListenAsync()
        {
            try
            {
                File.Delete(SocketPath);
                using var listener = new Socket(AddressFamily.Unix, SocketType.Stream, ProtocolType.Unspecified);
                listener.Bind(new UnixDomainSocketEndPoint(SocketPath));
                File.SetUnixFileMode(SocketPath, UnixFileMode.UserRead | UnixFileMode.UserWrite);
                listener.Listen(8);
                while (true)
                {
                    var client = await listener.AcceptAsync().ConfigureAwait(false);
                    _ = Task.Run(() => ServeAsync(client));
                }
            }
            catch (Exception error)
            {
                Console.Error.WriteLine($"[Shinobi bridge] {error}");
            }
        }

        private static async Task ServeAsync(Socket client)
        {
            using var stream = new NetworkStream(client, ownsSocket: true);
            using var reader = new StreamReader(stream, Encoding.UTF8);
            using var writer = new StreamWriter(stream, new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
            string? line;
            while ((line = await reader.ReadLineAsync().ConfigureAwait(false)) != null)
            {
                string answer;
                try
                {
                    answer = await AnswerAsync(JsonNode.Parse(line)!.AsObject()).ConfigureAwait(false);
                }
                catch (Exception error)
                {
                    answer = new JsonObject { ["error"] = $"{error.GetType().Name}: {error.Message}" }.ToJsonString();
                }
                await writer.WriteLineAsync(answer).ConfigureAwait(false);
            }
        }

        private static readonly ConcurrentDictionary<string, (Type Message, MethodInfo Reply, object Handler)> Handlers = new();

        private static async Task<string> AnswerAsync(JsonObject request)
        {
            var solution = workspace?.CurrentSolution;
            if (request["hello"] != null)
            {
                return new JsonObject
                {
                    ["hello"] = new JsonObject
                    {
                        ["pid"] = Environment.ProcessId,
                        ["solution"] = solution?.FilePath,
                        ["projects"] = solution?.Projects.Count(),
                        ["workspace"] = workspace?.GetType().FullName,
                        ["roslyn"] = typeof(Workspace).Assembly.GetName().Version?.ToString(),
                    },
                }.ToJsonString();
            }
            if (solution == null)
            {
                return new JsonObject { ["error"] = "no workspace yet (DotRush has not asked for code actions)" }.ToJsonString();
            }
            var file = request["file"]!.GetValue<string>();
            var id = solution.GetDocumentIdsWithFilePath(file).FirstOrDefault()
                ?? throw new InvalidOperationException($"{file} is in no loaded project");
            var document = solution.GetDocument(id)!;
            var name = request["handler"]!.GetValue<string>();
            var (messageType, reply, handler) = Handlers.GetOrAdd(name, Resolve);
            var message = request["message"].Deserialize(messageType, Json);
            // DocumentHandler<TMessage,TResponse>.ExecuteAsync(message, document, ct), wrapped in ReplyAsync as in the other builds
            var task = (Task)reply.Invoke(null, [handler, message, document, CancellationToken.None])!;
            await task.ConfigureAwait(false);
            var result = task.GetType().GetProperty("Result")!.GetValue(task);
            return JsonSerializer.Serialize(result, result!.GetType(), Json);
        }

        private static (Type, MethodInfo, object) Resolve(string name)
        {
            var type = typeof(ShinobiBridgeProvider).Assembly.GetType(name) ?? throw new InvalidOperationException($"no handler {name}");
            var baseType = type.BaseType!;
            while (!baseType.IsGenericType || baseType.GetGenericTypeDefinition() != typeof(DocumentHandler<,>))
            {
                baseType = baseType.BaseType!;
            }
            var args = baseType.GetGenericArguments();
            var bridge = typeof(ShinobiBridgeProvider).GetMethod(nameof(RunAsync), BindingFlags.NonPublic | BindingFlags.Static)!.MakeGenericMethod(args);
            return (args[0], bridge, Activator.CreateInstance(type)!);
        }

        // Called through reflection with the handler as `this` argument's stand-in (first parameter of an open delegate would also do)
        private static Task<HandlerReply<TResponse>> RunAsync<TMessage, TResponse>(DocumentHandler<TMessage, TResponse> handler, TMessage message, Document document, CancellationToken ct)
            => DocumentHandler<TMessage, TResponse>.ReplyAsync(() => handler.ExecuteAsync(message, document, ct));
    }
}
