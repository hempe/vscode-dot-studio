using Lib;

Console.WriteLine("start");

// 1. thrown and caught in user code
try { throw new InvalidOperationException("caught in user code"); }
catch (InvalidOperationException) { Console.WriteLine("caught IOE"); }

// 2. a custom exception, thrown and caught in user code
try { throw new ProbeCustomException("custom"); }
catch (ProbeCustomException) { Console.WriteLine("caught custom"); }

// 3. FormatException thrown and caught inside a library call (non-user code)
Console.WriteLine($"lib parse: {Helper.ParseInternally("not a number")}");

// 4. NotSupportedException thrown in user code, caught by the library (user-unhandled)
Helper.Swallow(() => throw new NotSupportedException("user-unhandled"));
Console.WriteLine("after swallow");

// 5. ArgumentNullException unhandled: the process ends
string? missing = null;
ArgumentNullException.ThrowIfNull(missing);
Console.WriteLine("never");

public class ProbeCustomException(string message) : Exception(message);
