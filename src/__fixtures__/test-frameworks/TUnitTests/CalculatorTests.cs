using Numbers;

namespace TUnitTests;

public class CalculatorTests
{
    [Test]
    public async Task TUnitAdds()
    {
        await Assert.That(Calculator.Add(1, 2)).IsEqualTo(3);
    }

    [Test]
    public async Task TUnitSubtracts()
    {
        await Assert.That(Calculator.Subtract(3, 2)).IsEqualTo(1);
    }

    [Test]
    public async Task TUnitFailsOnPurpose()
    {
        await Assert.That(Calculator.Add(2, 2)).IsEqualTo(5);
    }
}
