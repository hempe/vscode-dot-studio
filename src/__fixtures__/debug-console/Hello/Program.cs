using System.Runtime.InteropServices;
using System.Text.Json;

var info = new Dictionary<string, object?>
{
    ["pid"] = Environment.ProcessId,
    ["termProgram"] = Environment.GetEnvironmentVariable("TERM_PROGRAM"),
    ["outputRedirected"] = Console.IsOutputRedirected,
    ["inputRedirected"] = Console.IsInputRedirected,
};
if (OperatingSystem.IsWindows())
{
    info["consoleWindow"] = (long)Native.GetConsoleWindow();
    var ids = new uint[64];
    var count = Native.GetConsoleProcessList(ids, 64);
    info["consoleProcesses"] = ids.Take((int)count).Select(id => (long)id).ToArray();
}
Console.WriteLine("HELLO-CONSOLE-MARKER");
File.WriteAllText("started.json", JsonSerializer.Serialize(info));
// What Console.ReadLine gets when the input is redirected (the Debug Console has no input), on a thread of its own: it may wait
if (Console.IsInputRedirected)
{
    new Thread(() => File.WriteAllText("readline.json", JsonSerializer.Serialize(new { line = Console.ReadLine() }))) { IsBackground = true }.Start();
}
var counter = 0;
while (true)
{
    counter++; // breakpoint
    Thread.Sleep(300);
}

static class Native
{
    [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
    [DllImport("kernel32.dll")] public static extern uint GetConsoleProcessList(uint[] list, uint count);
}
