using Shop.Core.Catalog;
using Shop.Core.Pricing;

namespace Shop.Api.Catalog;

public record Quote(string Name, int Quantity, decimal Total)
{
    public static Quote For(Product product, int quantity, IDiscount discount)
    {
        // A breakpoint on the return shows net, off and total at the ends of the lines while debugging
        var net = product.Price * quantity;
        var off = discount.Amount(net, quantity);
        var total = net - off;
        return new Quote(product.Name, quantity, total);
    }
}
