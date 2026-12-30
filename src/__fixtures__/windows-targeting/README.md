# windows-targeting

A solution with a WPF app (`net10.0-windows`, UseWPF) and a cross-platform library, without EnableWindowsTargeting: on Linux and macOS its restore and build fail with NETSDK1100 until the property is set. Used by `src/test/e2e/check-windows-targeting.mjs`.
