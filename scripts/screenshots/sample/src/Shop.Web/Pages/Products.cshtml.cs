using Microsoft.AspNetCore.Mvc.RazorPages;
using Shop.Core.Catalog;
using Shop.Web.Services;

namespace Shop.Web.Pages;

public class ProductsModel(CatalogClient catalog) : PageModel
{
    public IReadOnlyList<ProductDto> Products { get; private set; } = [];

    public string? Error { get; private set; }

    public async Task OnGetAsync(CancellationToken cancellationToken)
    {
        try
        {
            Products = await catalog.ProductsAsync(cancellationToken);
        }
        catch (HttpRequestException e)
        {
            Error = e.Message;
        }
    }
}
