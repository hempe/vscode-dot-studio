/**
 * The `default` of a switch over a message union: a type of the union without its `case` makes `value` not `never`, a compile
 * error. At run time a message the switch does not know (from an older webview) is only reported, through `report`.
 */
export function assertNever(value: never, report: (value: unknown) => void): void {
    report(value);
}
