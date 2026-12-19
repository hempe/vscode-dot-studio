#!/bin/bash
# Copies the Contoso sample into the probe's temp folder and adds a multi-targeted project, a generator use and a Razor component
set -e
SRC="$1"
W="$2"
rm -rf "$W"
mkdir -p "$W"
cp -r "$SRC" "$W/Contoso"
cd "$W/Contoso"
find . \( -name bin -o -name obj \) -prune -exec rm -rf {} +
mkdir -p src/Shop.Multi
cat > src/Shop.Multi/Shop.Multi.csproj <<'EOF'
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFrameworks>net8.0;net10.0</TargetFrameworks>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
</Project>
EOF
cat > src/Shop.Multi/Platform.cs <<'EOF'
namespace Shop.Multi;

public static class Platform
{
    public static string Name()
    {
#if NET10_0_OR_GREATER
        return "ten";
#else
        return "eight";
#endif
    }
}
EOF
cat > src/Shop.Core/Catalog/ProductUse.cs <<'EOF'
namespace Shop.Core.Catalog;

public static class ProductUse
{
    public static string Show(Product product) => product.Describe() + BuildInfo.ProjectName;
}
EOF
mkdir -p src/Shop.Web/Components
cat > src/Shop.Web/Components/Counter.razor <<'EOF'
<h1>Counter</h1>

<p>Current count: @currentCount</p>

<button @onclick="IncrementCount">Click me</button>

@code {
    private int currentCount = 0;

    private void IncrementCount()
    {
        currentCount++;
        var missing = undefinedThing;
    }
}
EOF
sed -i 's#<Project Path="src/Shop.Generators/Shop.Generators.csproj" />#<Project Path="src/Shop.Generators/Shop.Generators.csproj" />\n    <Project Path="src/Shop.Multi/Shop.Multi.csproj" />#' Contoso.slnx
mkdir -p .vscode
echo '{}' > .vscode/settings.json
dotnet restore Contoso.slnx -v q
echo "workspace ready: $W/Contoso"
cat > "$W/Contoso/src/Shop.Core/Orders/Messy.cs" <<'EOT'
namespace Shop.Core.Orders;
public class Messy
{
public int A(int x){
if(x>0){return x+1;}
return    0;
}
}
EOT
