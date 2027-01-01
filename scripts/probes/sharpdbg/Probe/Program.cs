// PROBE (probe/2.1-sharpdbg): the console app the DAP checklist (check.mjs) debugs. Lines are found by their // L:<name> markers.
using System.Diagnostics;

namespace Probe;

[DebuggerDisplay("Order {Id} ({Lines.Count} lines)")]
public class Order
{
    public static int Created = 7;
    public int Id { get; set; }
    public List<int> Lines { get; } = new() { 1, 2, 3, 4 };
    public int? Discount { get; set; } = 5;
    public int Total() => Lines.Sum();
}

[DebuggerTypeProxy(typeof(BasketProxy))]
public class Basket
{
    internal readonly List<string> raw = new() { "apple", "pear" };
}

public class BasketProxy
{
    private readonly Basket basket;
    public BasketProxy(Basket basket) => this.basket = basket;
    public int ProxyCount => basket.raw.Count;
    public string ProxyFirst => basket.raw[0];
}

public class Counter
{
    public static int Instances = 3;
    public static string Label = "static-label";
    private int value = 1;
    public int Value => value;
}

public class OrderException(string message) : Exception(message);

public static class Program
{
    public static async Task<int> Main(string[] args)
    {
        Console.WriteLine($"ATTACHED={Debugger.IsAttached}"); // L:first
        var text = "hello";
        int? maybe = 5;
        int? none = null;
        var order = new Order { Id = 42 };
        var basket = new Basket();
        var counter = new Counter();
        Console.WriteLine($"{text} {maybe} {none} {order.Id} {basket.raw.Count} {counter.Value}"); // L:locals
        var sum = Add(2, 3); // L:stepin
        Console.WriteLine($"sum={sum}"); // L:afterstep
        var total = 0;
        for (var i = 0; i < 10; i++)
        {
            total += i; // L:loop
        }
        Console.WriteLine($"total={total}"); // L:aftertotal
        Console.WriteLine("run-to-cursor target"); // L:cursor
        var result = await ComputeAsync(order); // L:async
        try { throw new InvalidOperationException("IOE-MARK caught in user code"); } // L:ioe
        catch (InvalidOperationException) { }
        try { throw new ArgumentException("ARG-MARK caught in user code"); } // L:arg
        catch (ArgumentException) { }
        try { await Task.Run(() => throw new OrderException("ORDER-MARK user-unhandled")); } // L:order
        catch (OrderException) { }
        if (args.Contains("wait")) await Task.Delay(TimeSpan.FromMinutes(5));
        if (args.Contains("crash")) throw new NotSupportedException("NSE-MARK unhandled"); // L:crash
        Console.WriteLine($"DONE total={total} result={result}"); // L:done
        return 0;
    }

    static int Add(int a, int b)
    {
        var c = a + b; // L:inadd
        return c;
    }

    static async Task<int> ComputeAsync(Order order)
    {
        await Task.Delay(10);
        var sum = order.Total(); // L:inasync
        await Task.Yield();
        return sum * 2; // L:afteryield
    }
}
