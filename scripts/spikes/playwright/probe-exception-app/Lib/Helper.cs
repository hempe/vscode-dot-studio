namespace Lib;

public static class Helper
{
    // Thrown and caught inside the library (non-user code: Release build without symbols)
    public static int ParseInternally(string text)
    {
        try { return int.Parse(text); }
        catch (FormatException) { return -1; }
    }

    // Calls user code and swallows what it throws: user-unhandled for the debugger
    public static void Swallow(Action action)
    {
        try { action(); }
        catch (Exception) { }
    }
}
