using Lib;

namespace Demo;

public class OrderException(string message) : Exception(message);

public static class Program
{
    public static void Main()
    {
        for (var round = 0; ; round++)
        {
            File.WriteAllText("round.txt", round.ToString());
            try { throw new InvalidOperationException("IOE-MARK caught in user code"); }
            catch (InvalidOperationException) { }
            Helper.Swallow(() => throw new OrderException("ORDER-MARK swallowed by Lib"));
            Helper.Swallow(() => throw new NotSupportedException("NSE-MARK swallowed by Lib"));
            Thread.Sleep(300);
        }
    }
}
