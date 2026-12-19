using System.Diagnostics;

namespace Probe;

[DebuggerDisplay("Order {Id} ({Lines.Count} lines)")]
public class Order
{
    public int Id { get; set; }
    public List<int> Lines { get; } = new() { 1, 2, 3, 4 };
    public int? Discount { get; set; } = 5;
    public int Total() => Lines.Sum();
}

public static class Program
{
    public static async Task<int> Main(string[] args)
    {
        Console.WriteLine($"ATTACHED={Debugger.IsAttached}");                 // line 18
        Console.WriteLine($"ENV={Environment.GetEnvironmentVariable("PROBE_ENV")} ARGS={string.Join(",", args)}");
        var order = new Order { Id = 42 };
        var total = 0;
        for (var i = 0; i < 10; i++)
        {
            total += i;                                                       // line 24 (conditional: i == 7)
        }
        var result = await ComputeAsync(order);                               // line 26
        try
        {
            throw new InvalidOperationException("caught one");               // line 29
        }
        catch (InvalidOperationException) { }
        try
        {
            throw new ArgumentException("caught two");                       // line 33
        }
        catch (ArgumentException) { }
        if (args.Contains("read"))
        {
            Console.Write("NAME? ");
            var name = Console.ReadLine();
            Console.WriteLine($"HELLO {name}");
        }
        if (args.Contains("wait")) await Task.Delay(TimeSpan.FromMinutes(5)); if (args.Contains("loop")) Loop();
        Console.WriteLine($"DONE total={total} result={result}");             // line 43
        return 0;
    }

    static async Task<int> ComputeAsync(Order order)
    {
        await Task.Delay(10);
        var sum = order.Total();                                              // line 50
        await Task.Yield();
        return sum * 2;                                                       // line 52
    }

    static void Loop()
    {
        var acc = 0;
        for (var k = 0; k < 1000; k++)
        {
            acc += k;                                                         // LOOPLINE
        }
        Console.WriteLine($"LOOP {acc}");
    }
}
