using Microsoft.VisualStudio.TestTools.UnitTesting;
using Numbers;

namespace MSTestVsTest;

[TestClass]
public class CalculatorTests
{
    [TestMethod]
    public void VsTestAdds()
    {
        Assert.AreEqual(3, Calculator.Add(1, 2));
    }

    [TestMethod]
    public void VsTestDivides()
    {
        Assert.AreEqual(2, Calculator.Divide(4, 2));
    }

    [TestMethod]
    public void VsTestFailsOnPurpose()
    {
        Assert.AreEqual(5, Calculator.Add(2, 2), "MSTest on VSTest fails on purpose");
    }
}
