namespace Calc;

public static class Calculator
{
    public static int Add(int a, int b)
    {
        return a + b;
    }

    public static int Subtract(int a, int b)
    {
        return a - b;
    }

    /// <summary>Tested only on net10.0: covered in the merged report, not in the net8.0 one</summary>
    public static int Multiply(int a, int b)
    {
        return a * b;
    }

    /// <summary>No test calls it</summary>
    public static int Divide(int a, int b)
    {
        if (b == 0)
        {
            throw new System.DivideByZeroException();
        }
        return a / b;
    }
}
