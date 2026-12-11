using Xunit;

namespace Calc.Tests;

public class CalculatorTests
{
    [Fact]
    public void Adds()
    {
        Assert.Equal(3, Calculator.Add(1, 2));
    }

    [Fact]
    public void Subtracts()
    {
        Assert.Equal(1, Calculator.Subtract(3, 2));
    }

#if NET10_0_OR_GREATER
    [Fact]
    public void Multiplies()
    {
        Assert.Equal(6, Calculator.Multiply(2, 3));
    }
#endif

    [Fact]
    public void ExcludedAnswers()
    {
        Assert.Equal(42, Excluded.Answer());
    }
}
