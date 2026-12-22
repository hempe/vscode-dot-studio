using System.Globalization;
using System.Resources;

namespace Shop.Web.Resources;

// The texts of Labels.resx (Labels.de.resx with ?culture=de); a name without an entry shows as itself
public static class Texts
{
    private static readonly ResourceManager Labels = new("Shop.Web.Resources.Labels", typeof(Texts).Assembly);

    public static string Get(string name) => Labels.GetString(name, CultureInfo.CurrentUICulture) ?? name;
}
