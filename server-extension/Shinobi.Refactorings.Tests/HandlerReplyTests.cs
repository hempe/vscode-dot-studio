using System.Text.Json;

namespace Shinobi.Refactorings.Tests;

/// <summary>The answer of a handler carries its refusal: the server turns an exception into an empty answer, so the reason would be lost.</summary>
public class HandlerReplyTests
{
    [Fact]
    public async Task A_result_is_the_value()
    {
        var reply = await DocumentHandler<TypeAt, string?>.ReplyAsync(() => Task.FromResult<string?>("done"));
        Assert.Equal("""{"value":"done"}""", JsonSerializer.Serialize(reply));
    }

    [Fact]
    public async Task A_refusal_keeps_its_message()
    {
        // Pull Members Up to a class that has the member already (an apply-time refusal)
        var h = new Harness(("A.cs", """
            namespace App;
            public class Dog { public void Fetch() { } }
            public class Puppy : Dog { public void Wag() { } public new void Fetch() { } }
            """));
        var document = h.Document("A.cs");
        var text = (await document.GetTextAsync()).ToString();
        var position = Harness.At(text, "class Puppy", "Puppy");
        var info = (await PullUpEngine.InfoAsync(document, position, default))!;
        var fetch = info.Members.Single(m => m.Signature.Contains("Fetch")).Id;
        var reply = await DocumentHandler<PullUpRequest, ExtractInterfaceResult?>.ReplyAsync(
            () => new PullUpHandler().ExecuteAsync(new PullUpRequest(position, info.Targets.Single().Id, [fetch], []), document, default));
        Assert.Null(reply.Value);
        Assert.Null(reply.Error);
        Assert.Equal("Dog already has 'void Fetch()'.", reply.Refusal);
        Assert.Equal("Dog already has 'void Fetch()'.", JsonDocument.Parse(JsonSerializer.Serialize(reply)).RootElement.GetProperty("refusal").GetString());
    }

    [Fact]
    public async Task Another_exception_is_an_error_with_its_type()
    {
        var reply = await DocumentHandler<TypeAt, string?>.ReplyAsync(() => throw new ArgumentException("bad"));
        Assert.Null(reply.Refusal);
        Assert.Equal("ArgumentException: bad", reply.Error);
    }

    [Fact]
    public async Task An_InvalidOperationException_of_dotnet_itself_is_an_error_not_a_refusal()
    {
        // Single() on an empty list: a bug, which the user must not read as the refactoring's reason (#37)
        var reply = await DocumentHandler<TypeAt, string?>.ReplyAsync(() => Task.FromResult<string?>(Array.Empty<string>().Single()));
        Assert.Null(reply.Refusal);
        Assert.StartsWith("InvalidOperationException: ", reply.Error);
    }

    [Fact]
    public async Task A_RefactoringRefusedException_is_a_refusal()
    {
        var reply = await DocumentHandler<TypeAt, string?>.ReplyAsync(() => throw new RefactoringRefusedException("Nothing changed."));
        Assert.Null(reply.Error);
        Assert.Equal("Nothing changed.", reply.Refusal);
    }

    [Fact]
    public async Task A_cancellation_stays_one()
    {
        await Assert.ThrowsAsync<OperationCanceledException>(() => DocumentHandler<TypeAt, string?>.ReplyAsync(() => throw new OperationCanceledException()));
    }
}
