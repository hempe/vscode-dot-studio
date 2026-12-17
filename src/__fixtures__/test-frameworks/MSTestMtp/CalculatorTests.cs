using Microsoft.VisualStudio.TestTools.UnitTesting;
using Numbers;

namespace MSTestMtp;

[TestClass]
public class CalculatorTests
{
    [TestMethod]
    public void MtpAdds()
    {
        Assert.AreEqual(3, Calculator.Add(1, 2));
    }

    [TestMethod]
    public void MtpSubtracts()
    {
        Assert.AreEqual(1, Calculator.Subtract(3, 2));
    }

    [TestMethod]
    public void MtpFailsOnPurpose()
    {
        Assert.AreEqual(5, Calculator.Add(2, 2), "MSTest on MTP fails on purpose");
    }
}
