Types for the refactorings driven in the Playwright checks `scripts/spikes/playwright/check-refactor-*.mjs` (Pull Members Up,
Push Members Down, Use Base Type, Convert Abstract Class to Interface, Extract Interface and Superclass with "Use ... where possible").
Birds (Bird, Parrot) is for `check-refactor-real-solution.mjs`: Parrot.Speak needs `using System.Text;`, which Bird.cs lacks.
Each check works on its own copy in /tmp.
