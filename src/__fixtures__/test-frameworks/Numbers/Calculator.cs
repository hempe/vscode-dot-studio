namespace Numbers;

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

    public static int Divide(int a, int b)
    {
        if (b == 0)
        {
            return 0;
        }
        return a / b;
    }
}
