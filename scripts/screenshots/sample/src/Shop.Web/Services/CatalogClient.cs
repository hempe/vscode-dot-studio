using Shop.Core.Catalog;

namespace Shop.Web.Services;

// Reads the products from Shop.Api; its address is ShopApi:BaseAddress in appsettings.json
public class CatalogClient(HttpClient http)
{
    public async Task<IReadOnlyList<ProductDto>> ProductsAsync(CancellationToken cancellationToken = default) =>
        await http.GetFromJsonAsync<List<ProductDto>>("api/products/", cancellationToken) ?? [];
}
