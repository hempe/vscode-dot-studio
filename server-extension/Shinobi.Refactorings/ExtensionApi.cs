using System.Text.Json.Serialization;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.Extensions;

namespace Shinobi.Refactorings;

/// <summary>
/// What a handler answers: its result, or why it did not run. The server turns an exception of a handler into an empty answer (the
/// exception goes to its log, and newer servers pass it on in a shape of their own), so the reason travels in the answer: an
/// <see cref="RefactoringRefusedException"/> is a refusal (the user is told why, nothing changes), anything else an error (also .NET's
/// own <see cref="InvalidOperationException"/>, such as Single() on an empty list: a bug, not a reason).
/// </summary>
public sealed record HandlerReply<TResponse>(
    [property: JsonPropertyName("value")] TResponse? Value,
    [property: JsonPropertyName("refusal"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Refusal = null,
    [property: JsonPropertyName("error"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Error = null);

/// <summary>A refactoring's intended refusal: the message tells the user why it did not run (nothing changed).</summary>
public sealed class RefactoringRefusedException(string message) : Exception(message);

/// <summary>
/// A handler of a message about a document, for both versions of the server's extension API. Roslyn 5.13 moved the handler
/// interface from Microsoft.CodeAnalysis.ExternalAccess.Extensions into Microsoft.CodeAnalysis.Workspaces and passes the document in
/// the context; the build for 5.13 and later (ExtensionsApi=5.13, see the project file) implements that one.
/// </summary>
#if HOST_DOTRUSH
// The build for DotRush's server (prototype, ../Shinobi.Refactorings.DotRush): no handler interface there, its bridge calls ExecuteAsync
public abstract class DocumentHandler<TMessage, TResponse>
{
#else
public abstract class DocumentHandler<TMessage, TResponse> : IExtensionDocumentMessageHandler<TMessage, HandlerReply<TResponse>>
{
#endif
#if HOST_DOTRUSH
#elif EXTENSIONS_API_5_13
    public Task<HandlerReply<TResponse>> ExecuteAsync(TMessage message, ExtensionDocumentMessageContext context, CancellationToken cancellationToken)
        => ReplyAsync(() => ExecuteAsync(message, context.TextDocument as Document ?? throw new RefactoringRefusedException($"{context.TextDocument.Name} is not a source document."), cancellationToken));
#else
    public Task<HandlerReply<TResponse>> ExecuteAsync(TMessage message, ExtensionMessageContext context, Document document, CancellationToken cancellationToken)
        => ReplyAsync(() => ExecuteAsync(message, document, cancellationToken));
#endif

    public abstract Task<TResponse> ExecuteAsync(TMessage message, Document document, CancellationToken cancellationToken);

    /// <summary>The handler's result, or its refusal or error with the message (a cancellation stays one).</summary>
    public static async Task<HandlerReply<TResponse>> ReplyAsync(Func<Task<TResponse>> run)
    {
        try
        {
            return new HandlerReply<TResponse>(await run().ConfigureAwait(false));
        }
        catch (RefactoringRefusedException refusal)
        {
            return new HandlerReply<TResponse>(default, Refusal: refusal.Message);
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            return new HandlerReply<TResponse>(default, Error: $"{error.GetType().Name}: {error.Message}");
        }
    }
}
