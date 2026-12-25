# Enhanced refactorings

The C# extension's language server offers most refactorings in the lightbulb menu (Ctrl+.): rename, extract method, generate constructor and many more. This extension adds the ones Visual Studio and Rider have and the server lacks. They appear in the same menu, next to the server's own.

Refactorings that need choices ask them in a form in the editor area, like a dialog: it opens as a tab in front of your file.

- **Extract** (or Enter) applies.
- **Cancel**, **Esc** or closing the tab drops the refactoring and changes nothing.

## Hiding refactorings you never use

The entries are in the lightbulb and the Refactor menu (Ctrl+.); a setting hides the ones you never use.

The setting `shinobi.refactorings.disabled` (Settings > Extensions > Shinobi .NET Studio > Refactorings) lists the ones to hide. It is a list with a drop-down per row, and a change applies at once, without a reload.

A hidden refactoring is not offered and the C# server is not asked about it. Its command stays registered, so a key binding to it still works.

The entries sit in the group of the Refactor menu that fits them, so `editor.action.codeAction` key bindings can ask for a group (`{ "kind": "refactor.move" }`):

| Group | Kind | Refactorings |
|---|---|---|
| **Extract** | `refactor.extract` | Extract Interface, Extract Members to Partial Class, Extract Superclass, Extract Class and the checked Extract Method and Local Function |
| **Rewrite** | `refactor.rewrite` | Use Base Type and Convert Abstract Class ↔ Interface |
| **Move** | `refactor.move` | Pull Members Up and Push Members Down |
| **Move** | `refactor.move.namespace` | Move Type to Namespace |

### Hiding the C# server's own duplicates

Four of the server's own entries do what one of ours does, with fewer choices: *Extract interface...* ([Extract Interface](#extract-interface)), *Extract base class...* ([Extract Superclass](#extract-superclass)), *Extract method* and *Extract local function* ([the checked ones](#extract-method-checked)). This extension cannot remove another extension's entries, but the Open VSX C# extension can:

| C# extension | Setting `dotnet.codeActions.exclude` |
|---|---|
| `muhammad-sammy.csharp` (Open VSX) | From 11.10.3 (released 2026-12-05; Open VSX numbers it `11.10.3-gdbf28d82fc`) |
| `ms-dotnettools.csharp` (Microsoft) | No (checked in 11.15.9, 2026-12-16: the setting is not in its manifest and its code does not read it) |

The setting is a list of regular expressions, matched case-insensitively against the title of each code action. The actions whose title matches are not shown in the lightbulb or the Ctrl+. menu.

An expression that is not valid is ignored. A change applies to the next Ctrl+., without a reload.

To hide the four duplicates and nothing else, put this into your user or workspace `settings.json`:

```json
"dotnet.codeActions.exclude": [
    "^Extract interface\\.\\.\\.$",
    "^Extract base class\\.\\.\\.$",
    "^Extract method$",
    "^Extract local function$"
]
```

The `^` and `$` matter: our entries start with the same words (*Extract interface (choose members)...*, *Extract method (checked)...*) and run in the same language server. An expression such as `^Extract interface` would hide ours as well.

These match the server's English titles. With the editor in another display language the server's titles can be translated, and the expressions must match the titles your menu shows.

Checked with `muhammad-sammy.csharp` 11.10.5 (`src/test/e2e/probe-codeactions-exclude.mjs`, 2026-12-17):

- **Without the setting** the four show next to ours.
- **With it** they are gone and ours remain.
- **With Microsoft's 11.15.9** all of them stay.

## What is added, what is planned

Each refactoring below, whether Visual Studio has it, and where it stands here:

| Refactoring | Visual Studio | Here |
|---|---|---|
| Extract Interface with a dialog (members, name, new file) | Yes | ✅ [Added](#extract-interface) |
| Extract Members to Partial Class (pick members, they move to `Type.<Name>.cs`) | No (Rider) | ✅ [Added](#extract-members-to-partial-class) |
| Extract Superclass (pick members, per member "make abstract"; the result is compiled before it is applied) | Yes (Extract Base Class) | ✅ [Added](#extract-superclass) |
| Extract Method / Extract Local Function with the compiler's check (the server's own makes uncompilable `out` parameters) | Yes | ✅ [Added](#extract-method-checked) |
| Rename, Generate Constructor, Encapsulate Field, Use file-scoped namespace, Use primary constructor, Move Type to File, ... | Yes | ➖ The C# server offers them in Ctrl+. already; not repeated here |
| Pull Members Up (pick members and the base class or interface, with a warning for members that use what stays) | Yes | ✅ [Added](#pull-members-up) |
| Use Base Type Where Possible (a checkbox of Extract Interface and Extract Superclass, and an action on a type's name) | No (Rider) | ✅ [Added](#use-base-type-where-possible) |
| Push Members Down (pick members and the derived types, or leave an abstract declaration) | No (Rider) | ✅ [Added](#push-members-down) |
| Convert Abstract Class ↔ Interface | No (Rider) | ✅ [Added](#convert-abstract-class--interface) |
| Extract Class (members go to a new class the type delegates to) | No (Rider) | ✅ [Added](#extract-class) |
| Move Type to Namespace (pick the namespace) | Yes | ✅ [Added](#move-type-to-namespace) |
| Change Signature (add, remove, reorder, rename, retype parameters and update the callers) | Yes | ✅ [Added](#change-signature) |
| Extract Interface: generic constraints of the type | Yes | ✅ Added: the interface gets the type's `where` clauses |
| Generate TypeScript Interface (the TypeScript of C# types as System.Text.Json writes them, for a web frontend) | No (extensions: TypeWriter, Reinforced.Typings) | ✅ [Added](#generate-typescript-interface) |

Every refactoring here follows the same pattern: the lightbulb entry opens the form, the confirm button applies, Cancel or Esc changes nothing.

A refactoring that writes a new type or file (Extract Interface, Extract Superclass, Extract Class, Extract Members to Partial Class) stops with a message when a type of that name or a file of that name exists already, instead of writing over it.

They run inside the C# extension's language server, Microsoft's (`ms-dotnettools.csharp`) or the Open VSX one (`muhammad-sammy.csharp`). A check runs every night against the newest versions of both, the pre-release included, so a change of the server is found before it reaches you. If a C# extension version still cannot run them, a message says so once and Ctrl+. shows the server's own refactorings ([Troubleshooting](troubleshooting.md)).

They were built in the order of their cost, cheapest first ([in the history](history.md#refactorings-inside-the-c-server-done-2026-11-04-released-in-030)). A refactoring the C# server gets itself later is dropped from here. Ideas go to [GitHub issues](https://github.com/hempe/vscode-dot-studio/issues).

## Extract Interface

Writes an interface from public members of a class, struct or record that you pick, and makes the type implement it. Visual Studio and Rider call it the same.

Useful when callers should depend on a contract rather than on the class: to give them a narrower view of it, or to put another implementation in its place in tests.

Before:

```csharp
public class Order
{
    private readonly List<OrderLine> _lines = [];
    public IReadOnlyList<OrderLine> Lines => _lines;
    public decimal Total => _lines.Sum(line => line.Quantity * line.Price);
    public void Add(OrderLine line) => _lines.Add(line);
}
```

After (Lines and Total picked, the interface named `IReadOnlyOrder`):

```csharp
public interface IReadOnlyOrder
{
    IReadOnlyList<OrderLine> Lines { get; }
    decimal Total { get; }
}

public class Order : IReadOnlyOrder
{
    private readonly List<OrderLine> _lines = [];
    public IReadOnlyList<OrderLine> Lines => _lines;
    public decimal Total => _lines.Sum(line => line.Quantity * line.Price);
    public void Add(OrderLine line) => _lines.Add(line);
}
```

Put the cursor on the name of a class, struct or record and press Ctrl+. > **Extract interface (choose members)...**.

The server's own *Extract interface...* next to it takes every public member without asking; it can be [hidden with a setting](#hiding-the-c-servers-own-duplicates).

![Extract Interface from Order: IReadOnlyOrder with Lines and Total, Add left out; Order implements it](images/extract-interface.gif)

The form has:

- **New interface name:** `I` plus the type's name; it must be a C# identifier.
- **Generate into:** a **new file** next to the type (`IOrder.cs`, with the usings and the namespace of the type's file; the default, like Visual Studio) or **the same file**, above the type.
- **Select public members to form interface:** the type's public instance methods, properties (indexers too) and events, all checked; **Select all** and **Deselect all**. A preview shows the interface as it will be written, in the colours of your colour theme.

On Extract the interface is created and the type gets it as a base type (`public class Order : IOrder`). The new file only holds the usings the interface needs. If the new file already exists you are told and nothing changes.

Both files are saved (the edited one only when it had no other unsaved changes), so a build sees the new file at once. Ctrl+Z in the type's editor undoes the base type.

In a project with several target frameworks (`<TargetFrameworks>`) the C# server does not notice new files by itself: the types that use them keep "could not be found" until a reload. The extension touches the project file so the server reads the project again.

The interface of a generic type has the type's type parameters and their `where` constraints (`IBox<T> where T : class, IComparable<T>`), and the new file the usings the constraints need.

Not covered yet: members with explicit interface implementations or `internal` visibility are not listed.

## Extract Members to Partial Class

Moves members of a type into a second file that declares another part of the same `partial` type. The type and its callers stay exactly as they were; only the code is spread over two files. Rider calls it *Extract Members to Partial*; Visual Studio does not have it.

Useful when a type has grown too long to read in one file, or when one group of members (the editing methods, the serialization) belongs together.

Before:

```csharp
// Order.cs
public class Order
{
    private readonly List<OrderLine> _lines = [];
    public decimal Total => _lines.Sum(line => line.Quantity * line.Price);
    public void Add(OrderLine line) => _lines.Add(line);
}
```

After (Add moved to the part `Editing`):

```csharp
// Order.cs
public partial class Order
{
    private readonly List<OrderLine> _lines = [];
    public decimal Total => _lines.Sum(line => line.Quantity * line.Price);
}

// Order.Editing.cs
public partial class Order
{
    public void Add(OrderLine line) => _lines.Add(line);
}
```

Put the cursor on the name of a class, struct or record and press Ctrl+. > **Extract members to partial class...** to split a big type into files without changing it.

![Extract Members to Partial Class from Order: the part Editing gets Add, in Order.Editing.cs](images/extract-partial.gif)

The form has:

- **The name of the part:** `Part` by default; the file is `Order.Part.cs`, next to the type, in the same namespace and namespace style.
- **The members to move:** fields, constructors, methods, properties, events and nested types, each with its kind; **Select all** and **Deselect all**.
- **A preview** of the new part with the bodies folded.

**Move** does this:

1. makes the type `partial` (and the types around it when it is nested);
2. takes the chosen members out of the file together with their comments and attributes;
3. writes them into the new file with the `using`s they need;
4. saves both files.

Nothing else changes: no references are touched, the type is the same type. The new part repeats `partial`, the keyword, the name and the type parameters of the type; accessibility, base types and constraints stay with the first part.

## Extract Superclass

Creates a new base class, moves the members you pick into it and makes the class derive from it. Visual Studio calls it *Extract Base Class*, Rider *Extract Superclass*.

Useful when you are about to write a second class that needs the same members: extract them first, then derive the new class from the base too.

Before:

```csharp
public class Order
{
    private readonly List<OrderLine> _lines = [];
    public decimal Total => _lines.Sum(line => line.Quantity * line.Price);
    public void Add(OrderLine line) => _lines.Add(line);
}
```

After (`_lines` and Total moved up to `OrderBase`; Add stays and still uses `_lines`, so it becomes `protected`):

```csharp
public class OrderBase
{
    protected readonly List<OrderLine> _lines = [];
    public decimal Total => _lines.Sum(line => line.Quantity * line.Price);
}

public class Order : OrderBase
{
    public void Add(OrderLine line) => _lines.Add(line);
}
```

Put the cursor on the name of a class and press Ctrl+. > **Extract superclass (choose members)...**

The server's own *Extract base class...* stays in the menu unless it is [hidden with a setting](#hiding-the-c-servers-own-duplicates). It takes no choices and can produce code that does not compile (on a partial class with an interface it rewrote a whole file with dozens of duplicate `using` lines). Prefer this one.

![Extract Superclass from Order: _lines, Lines and Total move up to OrderBase; Add stays, so _lines becomes protected](images/extract-superclass.gif)

The form has:

- **The name of the base class** (`<Type>Base`).
- **Generate into:** a new file next to the type, or the same file above it.
- **The members to move up** (none are checked at first). Methods and properties have an **abstract** box: the base class then only declares the member abstract and the type keeps its body as an `override`.
- **A preview** of the base class.

What it does:

- **The base class:**
  - takes the type's old base class (`Foo : Old` becomes `Foo : FooBase` and `FooBase : Old`), while the type keeps its interfaces (`Foo : FooBase, IDisposable`);
  - repeats the type parameters and their constraints;
  - is `abstract` when a member is declared abstract;
  - gets the usings it needs copied;
- a **private** member that the type (or another part of it) still uses becomes `protected`, so do private accessors (`{ get; private set; }`); private members that only the moved members use stay private;
- a member that uses members that stay behind (`_count` in `Inc()`) cannot reach them from the base class: the form warns and **Move them too** checks what they use, also in turn; the confirm button stays off until that is settled.

What it refuses, with the reason, and never generates half of:

- structs, records and static classes are not offered; a **nested** class is refused (the base class would have to be nested too);
- a class that is **partial** works when no *other* part names a base class (the type keeps `: Base` on the part you extract from; members of this part only are listed, the other parts may use what moves, they are checked); otherwise the message names the part;
- a base class without a constructor without arguments, and constructors that call `base(...)` with arguments: the new base class would need constructors that pass them on, which is not supported yet;
- a member that uses something declared in another part of the type cannot move.

**The result is compiled first** (a fork of the solution in the language server: the changed file and the new one). When the edit would add compiler errors, nothing is applied and a dialog lists the first ones.

The same check runs for Extract Interface and Extract Members to Partial. Both files are saved after a successful extraction, as for the other refactorings.

## Extract Method (checked)

Extract Method turns selected statements or an expression into a new method and puts a call in their place; the values the selection reads become parameters. Useful to give a piece of a long method a name, or to reuse it.

The C# server, Visual Studio and Rider all have it. The entries here are the server's Extract Method and Extract Local Function with a compile check added, for the case where the server's result does not compile (below).

Before (`foreach` loop selected):

```csharp
public decimal Total(decimal net, int quantity)
{
    var total = net * quantity;
    foreach (var discount in discounts)
    {
        total -= discount.Amount(total, quantity);
    }
    return Math.Round(total, 2);
}
```

After (the server names the method `NewMethod` and starts a rename of it):

```csharp
public decimal Total(decimal net, int quantity)
{
    var total = net * quantity;
    total = NewMethod(quantity, total);
    return Math.Round(total, 2);
}

private decimal NewMethod(int quantity, decimal total)
{
    foreach (var discount in discounts)
    {
        total -= discount.Amount(total, quantity);
    }

    return total;
}
```

Select statements or an expression and press Ctrl+. > **Extract method (checked)...** or **Extract local function (checked)...**. They sit next to the server's own *Extract method* and *Extract local function* (those can be [hidden with a setting](#hiding-the-c-servers-own-duplicates)).

It uses the server's own edit (name `NewMethod`, parameters, placement and the rename afterwards stay the server's) and checks it before it is applied.

Why: the server makes a variable that the selection assigns only on some paths an `out` parameter and does not assign it in the new method, so the result does not compile (CS0177). The typical selection is a condition with `out var` or a pattern variable behind `&&`:

```csharp
if (this.map.TryGetValue(name, out var forId)
    && forId != null
    && forId.TryGetValue(langKey ?? string.Empty, out var item))
```

becomes `NewMethod(name, langKey, out item)` whose body returns the condition and never assigns `item` when `forId` is null.

The checked entry repairs that:

1. It compiles the server's edit on a copy of the solution.
2. For every CS0177 on an `out` parameter of the new method it adds `item = default;` as the first line of that method (`default(T)` in projects below C# 7.1).
3. It compiles again and applies the result only when it adds no compiler errors.

What it does not repair: `ref` and `out` in `async` methods, iterators and lambdas (CS1988 and friends), and anything else that does not compile. Nothing is applied then, and a dialog lists the first compiler errors. Use the server's entry and fix the result by hand, or change the selection.

The entries show where the server offers its own (a selection the server cannot extract gets none), and only for the server's English titles.

## Pull Members Up

Moves members from a class into its base class or into an interface it implements, so other derived classes or the interface's users get them too. Visual Studio and Rider call it the same.

Useful when two classes share code that belongs in their common base.

Before:

```csharp
public interface IDiscount
{
    decimal Amount(decimal total, int quantity);
}

public class BulkDiscount : IDiscount
{
    public string Name => "Bulk discount";
    public bool AppliesTo(int quantity) => quantity >= 10;
    public decimal Amount(decimal total, int quantity) => AppliesTo(quantity) ? total * 0.1m : 0;
}
```

After (Name and AppliesTo pulled up to `IDiscount`; the class keeps its implementation):

```csharp
public interface IDiscount
{
    decimal Amount(decimal total, int quantity);
    string Name { get; }
    bool AppliesTo(int quantity);
}

public class BulkDiscount : IDiscount
{
    public string Name => "Bulk discount";
    public bool AppliesTo(int quantity) => quantity >= 10;
    public decimal Amount(decimal total, int quantity) => AppliesTo(quantity) ? total * 0.1m : 0;
}
```

Put the cursor on a member's name (or on the class's name) and press Ctrl+. > **Pull members up...**.

It is offered for classes that have a base class or an interface declared in this solution's source. A base class from a NuGet package or the framework cannot be edited and is not listed.

![Pull Members Up from BulkDiscount: Name and AppliesTo go to the interface IDiscount](images/pull-members-up.gif)

The form has:

- **Pull up to:** the base classes (nearest first) and the interfaces the class implements, with the file and project each is declared in. A target in another file or project is edited there.
- **Members to pull up:** the class's methods, properties, events, fields and nested types; the member the cursor was on is checked at the start.
  - **Class target:** a method or property has an **abstract** box. The base class then only declares it abstract (and becomes abstract itself when it was not) and the class keeps the body as an `override`.
  - **Interface target:** the class keeps its implementation and the interface gets the signature. Members an interface cannot have (non-public, static, fields, nested types) are off with the reason.
- A preview of what the target gets.

What it does for a class target:

- the chosen members move (with their comments) to the end of the base class;
- the usings they need that the base class's file lacks are added there;
- a `private` member the class still uses becomes `protected` (also private accessors);
- an abstract member makes the base class abstract.

A member that uses members that stay in the class (`_barks` in `Bark()`) cannot reach them from the base class. The form warns and **Pull them up too** checks what they use, also in turn; the button stays off until that is settled.

What it refuses, with the reason, and never half-applies:

- a member the target already has (the same name and, for methods, the same parameter types; for an interface also a member that implements one the interface inherits): the form shows it off for that target, with the reason;
- generic base classes and interfaces are not offered (their type arguments would have to be mapped);
- a member that uses something declared in another part of a partial class.

**The result is compiled first**, in the projects it touches (the class's, the target's): an edit that adds compiler errors is not applied and a dialog lists the first ones.

That is also how the cases the refactoring does not rewrite show up:

- **CS0534:** pulling an abstract member while another class derives from the base class without implementing it lists "does not implement inherited abstract member" for each.
- **CS0144:** making a base class abstract where it is created with `new`.

Implement the member there first, or pull it up as a normal member.

The changed files are saved when they had no other unsaved changes, so a build sees them at once.

Not covered yet:

- generating `throw new NotImplementedException()` stubs in the other derived classes;
- moving a member between classes in two projects when the base project does not reference what the member uses (the compile check then refuses it).

## Push Members Down

Moves members from a base class into the classes derived from it. Useful when only some derived classes need a member, so it does not belong in the base; or to leave the base an abstract declaration and let each derived class implement it.

Before:

```csharp
public class Discount
{
    public string Name { get; init; } = "Discount";
    public int MinimumQuantity { get; init; } = 10;
    public decimal Rate { get; init; } = 0.1m;
}

public class BulkDiscount : Discount
{
    public decimal Amount(decimal total, int quantity) => quantity >= MinimumQuantity ? total * Rate : 0;
}
```

After (MinimumQuantity and Rate pushed down to `BulkDiscount`):

```csharp
public class Discount
{
    public string Name { get; init; } = "Discount";
}

public class BulkDiscount : Discount
{
    public decimal Amount(decimal total, int quantity) => quantity >= MinimumQuantity ? total * Rate : 0;
    public int MinimumQuantity { get; init; } = 10;
    public decimal Rate { get; init; } = 0.1m;
}
```

Rider's refactoring, the opposite of Pull Members Up; Visual Studio does not have it.

Put the cursor on a class's name or on one of its members and press Ctrl+. > **Push members down...**. It is offered for classes that have a class derived from them in this solution's source (directly derived classes only; generic classes, on either side, are not supported).

![Push Members Down from Discount: MinimumQuantity and Rate move down to BulkDiscount, Name stays](images/push-members-down.gif)

The form has:

- **Push down to:** the derived classes with their file and project, all checked. A class in another file or project is edited there.
- **Leave an abstract declaration** (off): the class keeps an abstract declaration of each method and property and the checked derived classes get the body as an `override` (the class becomes abstract); fields and nested types always move.
- **Members to push down:** the class's members; the one the cursor was on is checked at the start. When a member that leaves is used by one that stays (`Report()` uses `Energy`), the form warns, and **Push it down too** checks the users, also in turn; with the abstract declaration left nothing is lost and no warning shows.
- A preview of what the derived classes get.

What it does:

- the chosen members are copied (with their comments) to the end of each chosen derived class;
- the usings they need that the derived class's file lacks are added there;
- the members leave the class (or become abstract declarations);
- a `private` member of the class that a pushed member uses stays and becomes `protected`, so the derived class can reach it.

It refuses a member a chosen derived class has already (the same name and, for methods, the same parameter types).

**The result is compiled first**, in every project it touches. What the refactoring does not rewrite shows up as errors and nothing is applied:

- **CS1061:** code that used the member through the class (`animal.Rest()`);
- **CS0534:** a derived class that was not chosen and now misses an abstract member;
- **CS0535:** an interface the class implemented with the member.

Push down to those classes as well, or implement the member there first.

## Extract Class

Moves fields, properties and methods out of a class into a new class. The old class keeps an instance of the new one and forwards its public members to it, so callers do not change. Unlike Extract Superclass, the result is composition, not inheritance.

Useful when a class does two jobs and one of them (keeping the order lines, say) can stand on its own.

Before:

```csharp
public class Order
{
    private readonly List<OrderLine> _lines = [];
    public decimal Total => _lines.Sum(line => line.Quantity * line.Price);
    public void Add(OrderLine line) => _lines.Add(line);
}
```

After (`_lines` and Total moved to `OrderLines`; Add stays and reaches `_lines` through the field, so `_lines` becomes `internal`):

```csharp
public class OrderLines
{
    internal readonly List<OrderLine> _lines = [];
    public decimal Total => _lines.Sum(line => line.Quantity * line.Price);
}

public class Order
{
    private readonly OrderLines _orderLines = new OrderLines();
    public decimal Total => _orderLines.Total;
    public void Add(OrderLine line) => _orderLines._lines.Add(line);
}
```

Rider's refactoring; Visual Studio does not have it.

Put the cursor on a class's name and press Ctrl+. > **Extract class (choose members)...**. It is offered for classes that are not generic, nested, partial or static, and have no primary constructor.

![Extract Class from Order: _lines, Lines and Total move to OrderLines, Order keeps forwarding members](images/extract-class.gif)

The form has:

- **Name of the new class** (`<Type>Helper` at the start) and **Generate into:** a new file next to the type, or the same file above it.
- **Members to move:** methods, properties and fields (nothing is checked at the start). Not offered, with the reason shown: `virtual`, `abstract`, `override`, `sealed`, `new`, `extern` and `partial` members, members that implement an interface, events, indexers, nested types, `init` accessors, and members that use `this` or `base` themselves.
- A warning when a picked member uses a `private` or `protected` member that stays: the new class could not reach it. **Move it too** checks it (and what it uses in turn). `public` and `internal` members that stay are reached through a reference to the type.
- A preview of the new class.

What it does:

- **The new class:** the chosen members move to it. The type gets a `private readonly` field of it (`_orderHelper`):
  - **a field initializer** when the moved members need nothing of the type;
  - **otherwise** the type's constructors create it with `new OrderHelper(this)` (a type without a constructor gets one), and the new class keeps the owner in `_owner`, through which its members reach what stays (`_owner.Id`);
  - **no field** if every moved member is `static`: the new class is `static` then.
- **Uses inside the type:** uses of the moved members go through the field (`Bump()` and `this.Bump()` become `_orderHelper.Bump()`).
- **Forwarding members:** moved members that were `public`, `protected` or `internal` stay in the type as one-line forwarding members (`public int Total => _orderHelper.Total;`, a field becomes a forwarding property), so no caller anywhere changes. Moved `private` members just leave.
- **Accessibility in the new class:** `protected` and `internal` members become `internal`, and a `private` member stays `private` unless the type still uses it (then it becomes `internal`).
- **Usings:** the usings the moved code needs go to the new file.

**The result is compiled first.** What it does not rewrite shows up as errors and nothing is applied:

- a `readonly` field that the type assigns in its constructor (CS0191);
- another instance of the type reaching a moved `private` member (`other._count`);
- a public field that others pass as `ref` or `out`.

Move those members as well, or change that code first.

Not covered:

- attributes of members that stay as forwarding members are dropped (they move with the member);
- a constructor with an expression body is refused when the field has to be created in it.

## Move Type to Namespace

Puts a type into another namespace and adds the `using` it now needs in every file that uses it, in all projects. Useful when a type sits in the wrong namespace after a reorganisation, without changing its file or folder.

Before:

```csharp
// BulkDiscount.cs
namespace Shop.Core.Pricing;

public class BulkDiscount : IDiscount { /* ... */ }

// Worker.cs
using Shop.Core.Pricing;

var calculator = new PriceCalculator([new BulkDiscount()]);
```

After (moved to `Shop.Core.Pricing.Discounts`; `IDiscount` is still seen from the enclosing namespace, so BulkDiscount.cs needs no `using`):

```csharp
// BulkDiscount.cs
namespace Shop.Core.Pricing.Discounts;

public class BulkDiscount : IDiscount { /* ... */ }

// Worker.cs
using Shop.Core.Pricing;
using Shop.Core.Pricing.Discounts;

var calculator = new PriceCalculator([new BulkDiscount()]);
```

Visual Studio's *Move to namespace*, with the namespace of your choice (the C# server's own *Change namespace* cannot take one).

Put the cursor on the name of a class, struct, record, interface or enum and press Ctrl+. > **Move type to namespace...**.

![Move Type to Namespace: BulkDiscount moves to Shop.Core.Pricing.Discounts, Worker.cs in another project gets the using](images/move-type-to-namespace.gif)

The form shows the namespace the type is in and an input for the new one; the namespaces your solution's source declares are suggested while you type. **Move** is off until the name is a valid, different namespace.

What it does:

- **The type:** its namespace declaration is renamed (a file-scoped namespace, or a block that holds only this type). From a block with other types it moves to a block of its own at the end of the file; a type in a file without a namespace gets `namespace X;`. The file stays where it is: use *Move type to file* or *Sync namespaces* to match the folder.
- **What it used:** the type keeps the usings of what it used from its old namespace and the ones around it (`using App;` for `Root` when `App.Old.Order` moves to `Shop.Orders`).
- **Everywhere it is used** (also in other projects): a place that no longer sees the new namespace gets `using <namespace>;` (callers of extension methods of a moved static class too); a name written with its namespace (`App.Old.Order`) gets the new one. Places that already see the namespace (inside it or an enclosing one, a `using` or a global using) are left alone.
- **A namespace that is empty now:** `using App.Old;` in the files that used it is changed to the new namespace, or removed when the file needs nothing from it.

It refuses:

- nested types;
- namespaces declared inside another namespace;
- partial types with several parts;
- a type that shares a file-scoped namespace (or a file without namespace) with other types: move it to its own file first.

**The result is compiled first** in every project it touches, and nothing is applied when it would add errors (a name that is now ambiguous, for one).

## Change Signature

Changes the parameter list of a method or constructor (add, remove, reorder, rename, retype) and updates every call to match, in all projects.

Useful when a method needs another argument or its parameters are in an awkward order, and changing the calls by hand would mean finding all of them.

Before:

```csharp
public decimal Total(decimal net, int quantity) { /* ... */ }

calculator.Total(1.5m, 12);
```

After (`quantity` moved up to be the first parameter):

```csharp
public decimal Total(int quantity, decimal net) { /* ... */ }

calculator.Total(12, 1.5m);
```

Visual Studio's *Change Signature*, Rider's too.

Put the cursor on the name of a method, a constructor or a local function, in its declaration or in a call, and press Ctrl+. > **Change signature...** (in the **Rewrite** group). The entry is not offered for methods declared in a library.

![Change Signature of a method: two parameters swapped, the call in another project follows](images/change-signature.gif)

The form lists the parameters in a table: move one up or down, rename it, give it another type, **Remove** it (a removed row stays visible and can be restored) or **Add parameter**.

A new parameter needs a name, a type and either what every call passes for it, or a default value (it is then optional and the calls leave it out).

A preview shows the new declaration. **Change Signature** is off while nothing changed or the list has a problem:

- a name that is no identifier or used twice;
- a required parameter behind an optional one;
- a `params` parameter that is not last.

What it does:

- **The declaration, and the methods that must stay equal:** the methods it overrides or implements, and those that override or implement it (also in other files and projects), get the same parameters. The form lists them. A method that overrides or implements one from a library is refused.
- **Every call:** the arguments follow the parameters (reordered, removed, the value for a new one). Where a parameter is left out in the middle (an optional one, a new one with a default value), the arguments behind it get their names. Named arguments stay named, and are renamed with the parameter. Constructor calls (`new T(...)`, `new(...)`, `: base(...)`, `: this(...)`) and calls of an extension method, in both forms (`x.Pad(1)` and `Pad(x, 1)`), change as well.
- **A renamed parameter:** its uses in the body, the `nameof`s, the named arguments and `<paramref>` in the documentation.
- **The documentation:** the `<param>` tags follow the new order, the tag of a removed parameter goes, a new parameter gets an empty tag.

Limits:

- **Extension methods:** the first parameter (`this`) stays where it is.
- **Not edited:** the return type, `ref`/`out`/`in` modifiers and attributes.
- **Method groups:** a reference that is not a call (such as `list.Select(Add)`) is left as it is and counted in the message; the compiler check then lists what no longer fits.
- **Side effects:** removing a parameter removes the arguments too, and with them whatever side effects they had; reordering changes the order the arguments are evaluated in.

**The result is compiled first** in every project it touches, and nothing is applied when it would add errors (an argument whose type no longer fits the new parameter type, for one).

## Convert Abstract Class ↔ Interface

Turns an abstract class into an interface, or an interface into an abstract class, and rewrites the classes that derive from it or implement it. Useful:

- **to an interface:** when an abstract class turns out to hold no state and a class needs to implement it next to another base class (a class can have one base class but many interfaces);
- **to an abstract class:** when an interface needs shared code and its implementers have no other base class.

Before:

```csharp
public abstract class Discount
{
    public abstract decimal Amount(decimal total, int quantity);
    public virtual string Describe(decimal total, int quantity) => $"{Amount(total, quantity):0.00} off";
}

public class BulkDiscount : Discount
{
    public override decimal Amount(decimal total, int quantity) => quantity >= 10 ? total * 0.1m : 0;
}
```

After (abstract class to interface; Describe stays as a default interface member):

```csharp
public interface Discount
{
    decimal Amount(decimal total, int quantity);
    string Describe(decimal total, int quantity) => $"{Amount(total, quantity):0.00} off";
}

public class BulkDiscount : Discount
{
    public decimal Amount(decimal total, int quantity) => quantity >= 10 ? total * 0.1m : 0;
}
```

Rider's refactoring; Visual Studio does not have it.

Put the cursor on the name of an abstract class or an interface and press Ctrl+. > **Convert abstract class to interface...** (or **Convert interface to abstract class...**, the title follows the direction).

![Convert Abstract Class to Interface: Discount becomes an interface, Describe stays as a default interface member, BulkDiscount loses override](images/convert-abstract-class.gif)

The form says what changes and lists the classes of this solution's source that derive from the class or implement the interface; they are rewritten too:

- **Abstract class → interface:** the declaration becomes `interface`, `public`, `abstract` and `virtual` leave the members, and the classes that derive from it lose `override` on what implements its members. Members with a body can only stay as default interface members (C# 8): the form asks for it with a checkbox, and without it nothing is converted.
- **Interface → abstract class:** the members become `public abstract` and the classes that implement it get `override` on what implemented its members and name it first in their base list.
- The type keeps its name; rename it (F2) to follow your naming. Every use of it stays valid.

What it refuses, with the reasons listed and the form not opened:

- **an abstract class** with state (fields, automatic properties, events with their own field), constructors or finalizers, nested types, operators, static, `new`, `sealed`, `extern` or non-public members, explicit interface implementations, or a base class;
- **an interface** that extends other interfaces or has static or non-public members;
- **users of the type** it cannot rewrite: a class that already has another base class, and structs, records or other interfaces that use the type.

**The result is compiled first** in every project it touches; if it would not compile nothing is changed and the errors are listed.

## Use Base Type Where Possible

Replaces a type in declarations with one of its base classes or interfaces wherever the code only uses what the base type has.

Useful after Extract Interface or Extract Superclass, so code depends on the new abstraction and accepts other implementations, without hunting down every parameter by hand.

Before:

```csharp
public static class DiscountReport
{
    public static string Describe(BulkDiscount discount, decimal total, int quantity) =>
        $"{discount.Amount(total, quantity):0.00} off";

    public static string Threshold(BulkDiscount discount) => $"from {discount.MinimumQuantity} items";
}
```

After (`IDiscount` chosen: Describe only calls Amount, which `IDiscount` has; Threshold uses MinimumQuantity, which it does not, so it keeps `BulkDiscount`):

```csharp
public static class DiscountReport
{
    public static string Describe(IDiscount discount, decimal total, int quantity) =>
        $"{discount.Amount(total, quantity):0.00} off";

    public static string Threshold(BulkDiscount discount) => $"from {discount.MinimumQuantity} items";
}
```

Rider's refactoring (Visual Studio does not have it): parameters, local variables and private fields that name a type use one of its base classes or interfaces instead, where everything done with them exists there. There are two ways to run it:

- **A checkbox** in the forms of **Extract Interface** and **Extract Superclass** ("Use IOrder instead of Order where possible", off by default).
- **An action of its own:** put the cursor on the name of a class, struct, record or interface and press Ctrl+. > **Use base type where possible...**.

The action is offered for types that have a base class or an interface declared in this solution's source. The form lists them with how many declarations each would be used in ("4 places, 2 in the parameters of public methods"); a target that would change nothing is off.

![Use Base Type for BulkDiscount: IDiscount chosen, Describe takes an IDiscount, Threshold keeps BulkDiscount because it uses MinimumQuantity](images/use-base-type.gif)

What it changes: the type name in the declaration of a **parameter** (of a method, constructor or local function), a **local variable** (`Order x = ...`, not `var`) or a **private field**.

It leaves the code alone where the value is used in a way the base type does not allow:

- a member only the type has is used (`order.Count` when the interface lacks it), or an extension method on the type;
- the value is cast, tested with `is` or `as`, passed by `ref`, `out` or `in`, returned, enumerated, locked or awaited;
- it is passed on to a parameter or variable of the type, unless that one changes as well (a chain `A(o) → B(o)` changes together or not at all);
- the type defines operators or conversions, or is generic (the standalone action says so).

Also not changed:

- **Methods that cannot change their signature** are skipped: overrides, virtual and abstract methods, interface implementations, extension methods and partial methods.
- **Other declarations:** properties, return types, generic arguments (`List<Order>`) and lambda parameters.

A parameter of a method other code can call changes its signature. A caller still compiles; a library that other assemblies were built against needs them rebuilt. The summary says how many.

**The result is compiled first.** What the analysis accepted but does not compile (an overload that now has the same signature, a conversion it did not see) is found by compiling halves of the changes on a copy of the solution. The offending ones are left out, and when none compiles nothing is changed.

After it ran, a message says how many places use the new type now.

## Generate TypeScript Interface

For a web frontend that talks to an ASP.NET Core API: the TypeScript of C# types, as System.Text.Json writes them as JSON. It is written from what the C# server knows about them (the compiler's types, not a reading of the text).

Visual Studio has no such command (extensions such as TypeWriter or Reinforced.Typings do it).

- **In the C# editor:** right-click > **Generate TypeScript Interface** (also in the Command Palette, *.NET: Generate TypeScript Interface*). What it takes:
  - with a selection: every type the selection touches;
  - without one: the class, record, struct, interface or enum the cursor is in (the innermost one, for a nested type);
  - on a line outside every type (the `using` lines): all types of the file.
- **In the Solution Explorer:** right-click a `.cs` file > **Generate TypeScript Interface**: all types of the file.

A quick pick asks where it goes: **Copy to Clipboard** or **Open in New Editor** (an unsaved TypeScript file). Its placeholder says how the property names are written and why. The indentation is the one of your TypeScript editor (`editor.tabSize`, `editor.insertSpaces` for TypeScript).

Every type a written type uses is written too, once, after it: the property types, the base class, the type arguments.

A C# type whose name TypeScript has itself (`Record`, `Partial`, `Date`...), or whose name two types share, gets the name of its namespace or containing type in front (`InventoryRecord`, `WarehouseItem`).

What it writes, as System.Text.Json does:

| C# | TypeScript |
|---|---|
| `string`, `char`, `DateTime`, `DateTimeOffset`, `DateOnly`, `TimeOnly`, `TimeSpan`, `Guid`, `Uri`, `Version` | `string` (ISO dates, `"01:30:00"`) |
| `int`, `long`, `double`, `decimal` and the other numbers | `number` |
| `bool` | `boolean` |
| `byte[]` | `string` (Base64) |
| `List<T>`, `T[]`, `IEnumerable<T>`, `HashSet<T>`, `IReadOnlyList<T>`... | `T[]` |
| `Dictionary<string, V>`, `IReadOnlyDictionary<K, V>` | `Record<string, V>` (`Record<number, V>` for number keys) |
| `object`, `JsonElement`, `JsonNode` | `unknown` |
| A class, record, struct or interface of the solution | `export interface`, with `extends` for its base class; generic types keep their type parameters (`Page<T>`, used as `Page<Order>`) |
| An enum | `export enum Status { Active = 0, ... }`; as strings (`export type Channel = 'Web' \| 'Phone';`) when a `JsonStringEnumConverter` is on the enum or in the options, with the converter's naming policy and `[JsonStringEnumMemberName]`; a `[Flags]` enum as strings is `string` |

- **Names:** `[JsonPropertyName]` as written; otherwise the project's naming policy, found in this order:
  1. a `PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower` (or `null`, `CamelCase`, `KebabCaseLower`...) in the source of the project or of a project that references it;
  2. camelCase when an ASP.NET Core project uses the types (the types' own project or one that references it, as an API that keeps its contracts in a library), or the code uses `JsonSerializerDefaults.Web`;
  3. otherwise the C# names, System.Text.Json's default.

  The policies follow System.Text.Json's rules (`URLValue` is `urlValue`).
- **Left out:** `[JsonIgnore]`, static, non-public and indexer properties, fields without `[JsonInclude]`. `[JsonExtensionData]` becomes `[key: string]: unknown;`.
- **`readonly`:** get-only properties (also computed ones, `=> ...`), `init` setters (the properties of positional records), non-public setters, `readonly` fields.
- **`null`:** `T | null` for `Nullable<T>` (`int?`) and for reference types marked `?` where nullable reference types are enabled (`#nullable enable` or `<Nullable>enable</Nullable>`); where they are not, a `string` stays `string`.
- **Optional (`?`)** only where the JSON can leave the property out: `[JsonIgnore(Condition = WhenWritingNull)]` on a nullable member (then it is `name?: T`, without `| null`) or `WhenWritingDefault`, and the same from `DefaultIgnoreCondition` in the options. Everything else is always written, and so required in TypeScript.
- **`required` and nullable:** `public required string? Owner { get; set; }` is legal C#. `required` only says that C# code must set it; under `WhenWritingNull` the serializer still leaves it out when it is null, so it is `owner?: string`, as the JSON is. Without `WhenWritingNull` it is `owner: string | null`.
- The summary of a type's or member's XML documentation becomes a `/** ... */` comment.

Example: for

```csharp
public class Customer
{
    public Guid Id { get; init; }
    public required string Name { get; set; }
    public string? Email { get; set; }
    public List<Order> Orders { get; set; } = [];
    [JsonIgnore] public string Password { get; set; } = "";
}

public record Order(int Number, decimal Total, DateTime? ShippedAt);
```

in an ASP.NET Core project, it writes

```ts
export interface Customer {
  readonly id: string;
  name: string;
  email: string | null;
  orders: Order[];
}

export interface Order {
  readonly number: number;
  readonly total: number;
  readonly shippedAt: string | null;
}
```

The options are read from the source as written: `options.PropertyNamingPolicy = ...`, `Converters.Add(new JsonStringEnumConverter(...))`, `DefaultIgnoreCondition = ...`, also in `AddJsonOptions(...)` and `ConfigureHttpJsonOptions(...)`.

Not taken into account:

- options built at run time some other way (read from configuration, a custom naming policy or converter);
- custom converters, `[JsonDerivedType]` polymorphism and `[JsonNumberHandling]`.

Like the refactorings, it runs in the C# extension's language server and needs it. The C# server's own messages (a file without types, a cursor outside a type) are in English.

## Keeping file and type names in step

In C# a file usually holds one type and carries its name (`Order` in `Order.cs`). When you rename one of them, the other one follows, so the two do not drift apart and you find the type by its file name.

Before:

```csharp
// Orders/Order.cs
public class Order { /* ... */ }
```

After (the class renamed to `PurchaseOrder` with F2, or the file renamed to `PurchaseOrder.cs`; every reference to the type follows):

```csharp
// Orders/PurchaseOrder.cs
public class PurchaseOrder { /* ... */ }
```

Like Visual Studio, a file and the type named after it are renamed together, in all three ways to rename:

- **In the Solution Explorer** (F2 on a `.cs` file): asks whether to rename the type of the same name and all references to it, then renames the file.
- **In VS Code's Explorer** (or any other rename of the file): once the file is renamed, the same question is asked (a message, not a dialog).
- **Rename Symbol on the type's name in the editor (F2, the context menu or the command palette):** the rename runs as it always does. When the file is named after the type, you are then asked whether to rename the file to the new name too. If a file with that name exists already, the file keeps its name and you are told.

### How a rename in the editor is noticed

The question does not depend on how the rename was started. The extension notices a rename of the type's name in a file of that name: a type declaration whose whole name was replaced by another one that the C# server reports.

- **Typing:** ordinary typing in the name never asks. A rename that changes only one character (`Item` to `Items`) looks like typing and is not noticed: use F2 for it.
- **Pasting:** a name pasted over the declaration does not ask either: only a rename counts.

To know a rename took place, the extension puts a rename provider in front of the C# extension's that hands each rename on to it unchanged (the C# extension's rename stays the one that runs). So a type nothing refers to yet gets the question from the context menu and the palette too.

### What is left alone

A file that only moves, a rename to a name that is no identifier and files that declare no type of that name are left alone. The type's rename is the C# server's, so it needs the C# extension.

## Needs

A C# extension that has the language server (`ms-dotnettools.csharp` or `muhammad-sammy.csharp`, with its Roslyn server, not OmniSharp).

The refactorings are a small .NET assembly (`out/server-extension/Shinobi.Refactorings.dll`, built with the extension) that the C# extension hands to its server; nothing else is installed.
