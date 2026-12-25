namespace Lib;

public static class Helper
{
    // Calls user code and swallows what it throws: user-unhandled for the debugger (this library is not user code)
    public static void Swallow(Action action)
    {
        try { action(); }
        catch (Exception) { }
    }
}
