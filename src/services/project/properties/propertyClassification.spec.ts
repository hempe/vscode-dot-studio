// Ported from jomblebee/csharp-solution-explorer (MIT, Copyright (c) 2026 jomblebee): test/solutionExplorer/projectProperties/propertyClassification.test.ts
import { classifyProperty } from './propertyClassification';
import {
  PROPERTY_CATALOG,
  sdkDefaultFor,
} from './propertyCatalog';
import type { Declaration } from '../../../parsers/projectPropertyScanner';

const definition = (tag: string) => {
  const found = PROPERTY_CATALOG.find((entry) => entry.tag === tag);
  if (!found) {
    throw new Error(`${tag} is not in the catalogue`);
  }
  return found;
};

const declared = (value: string, line = 3): Declaration => ({ state: "declared", line, value });

describe("classifyProperty — declared here", () => {
  it("is editable without waiting for MSBuild", () => {
    // The point: a value we can see in this file needs no evaluation to be safe to write.
    const status = classifyProperty({ definition: definition("Nullable"), declaration: declared("enable") });
    expect(status.origin).toBe("declared");
    expect(status.editable).toBe(true);
    expect(status.value).toBe("enable");
    expect(status.declaredLine).toBe(3);
    expect(status.canOverride).toBe(false);
  });

  it("shows the declared text and keeps the evaluation only as a hint", () => {
    const status = classifyProperty({
      definition: definition("NoWarn"),
      declaration: declared("$(NoWarn);NU1903"),
      evaluated: "NU1701;NU1903",
    });
    expect(status.value).toBe("$(NoWarn);NU1903");
    expect(status.evaluated).toBe("NU1701;NU1903");
  });

  it("warns about duplicate declarations", () => {
    const status = classifyProperty({
      definition: definition("Nullable"),
      declaration: { state: "declared", line: 7, value: "enable", duplicateLines: [3, 7] },
    });
    expect(status.duplicateLines).toEqual([3, 7]);
    expect(status.noteArgs).toEqual(["2"]);
  });
});

describe("classifyProperty — not editable", () => {
  it("locks a conditioned declaration and names the condition", () => {
    const status = classifyProperty({
      definition: definition("TreatWarningsAsErrors"),
      declaration: { state: "conditioned", lines: [5], conditions: ["'$(Configuration)'=='Release'"] },
      evaluated: "true",
    });
    expect(status.origin).toBe("conditioned");
    expect(status.editable).toBe(false);
    expect(status.conditions).toEqual(["'$(Configuration)'=='Release'"]);
    expect(status.value).toBe("true");
  });

  it("locks a multi-line or CDATA value with a reason", () => {
    for (const reason of ["multiLine", "cdata", "unexpectedLocation"] as const) {
      const status = classifyProperty({
        definition: definition("NoWarn"),
        declaration: { state: "unwritable", line: 4, reason },
      });
      expect(status.editable).toBe(false);
      expect(status.note ?? "").toMatch(/Edit the project file directly/);
    }
  });
});

describe("classifyProperty — inherited", () => {
  it("reports a Directory.Build.props declaration with its path and line", () => {
    const status = classifyProperty({
      definition: definition("NoWarn"),
      declaration: { state: "none" },
      origins: { imported: { file: "/repo/Directory.Build.props", line: 3, value: "$(NoWarn);NU1903", conditional: false } },
    });
    expect(status.origin).toBe("inherited");
    expect(status.editable).toBe(false);
    expect(status.canOverride).toBe(true);
    expect(status.inheritedFrom?.file).toBe("/repo/Directory.Build.props");
    expect(status.inheritedFrom?.line).toBe(3);
    expect(status.note).toBe("Inherited from {0}.");
    expect(status.noteArgs).toEqual(["Directory.Build.props"]);
  });

  it("shows a conditional imported definition as inherited when MSBuild ends up with its value", () => {
    const nullable = definition("Nullable");
    const imported = { file: '/r/Directory.Build.props', line: 4, value: 'enable', conditional: true };
    const status = classifyProperty({ definition: nullable, declaration: { state: "none" }, origins: { imported }, evaluated: 'enable' });
    expect(status).toMatchObject({ origin: 'inherited', value: 'enable', editable: false, canOverride: true });
  });

  it("shows a conditional imported definition as inherited before MSBuild answers", () => {
    const nullable = definition("Nullable");
    const imported = { file: '/r/Directory.Build.props', line: 4, value: 'enable', conditional: true };
    const status = classifyProperty({ definition: nullable, declaration: { state: "none" }, origins: { imported } });
    expect(status).toMatchObject({ origin: 'inherited', value: 'enable', editable: false, inheritedFrom: { file: '/r/Directory.Build.props', line: 4 } });
  });

  it("does not claim inheritance from a conditional imported definition whose condition did not apply", () => {
    const nullable = definition("Nullable");
    const imported = { file: '/r/Directory.Build.props', line: 4, value: 'enable', conditional: true };
    const status = classifyProperty({ definition: nullable, declaration: { state: "none" }, origins: { imported }, evaluated: 'disable', sdkDefault: 'disable' });
    expect(status).toMatchObject({ origin: 'default', value: 'disable', editable: true });
    expect(status.inheritedFrom).toBeUndefined();
  });

  it("infers an import when MSBuild reports a value the SDK default does not explain", () => {
    const status = classifyProperty({
      definition: definition("TreatWarningsAsErrors"),
      declaration: { state: "none" },
      evaluated: "true",
      sdkDefault: "false",
    });
    expect(status.origin).toBe("inherited");
    expect(status.editable).toBe(false);
    expect(status.note ?? "").toMatch(/imported file/);
  });

  it("does not claim inheritance from a non-empty evaluation alone", () => {
    // Real case: MSBuild reports LangVersion 14.0 for a net10.0 project that declares nothing. The SDK
    // computed it from the framework, so calling it "inherited" would lock a field that is safe to edit.
    const status = classifyProperty({
      definition: definition("LangVersion"),
      declaration: { state: "none" },
      evaluated: "14.0",
    });
    expect(status.origin).toBe("default");
    expect(status.editable).toBe(true);
    expect(status.noteArgs).toEqual(["14.0"]);
  });
});

describe("classifyProperty — overridden by a later file", () => {
  const nullable = definition("Nullable");
  const later = { file: '/r/Directory.Build.targets', line: 2, value: 'disable', conditional: false };

  it("locks a declared property that Directory.Build.targets overrides, naming the file", () => {
    const status = classifyProperty({ definition: nullable, declaration: { state: 'declared', line: 5, value: 'enable' }, origins: { later }, evaluated: 'disable' });
    expect(status).toMatchObject({ origin: 'overridden', value: 'disable', editable: false, overriddenBy: { file: '/r/Directory.Build.targets', line: 2 } });
    expect(status.note).toBe('Set after the project file by {0}; a value here would have no effect.');
    expect(status.noteArgs).toEqual(['Directory.Build.targets']);
  });

  it("locks an undeclared property that Directory.Build.targets sets", () => {
    const status = classifyProperty({ definition: nullable, declaration: { state: 'none' }, origins: { later }, evaluated: 'disable' });
    expect(status).toMatchObject({ origin: 'overridden', editable: false, canOverride: false });
  });
});

describe("classifyProperty — default and unknown", () => {
  it("is editable when MSBuild confirms the SDK default", () => {
    const status = classifyProperty({
      definition: definition("OutputType"),
      declaration: { state: "none" },
      evaluated: "Library",
      sdkDefault: "Library",
    });
    expect(status.origin).toBe("default");
    expect(status.editable).toBe(true);
    expect(status.noteArgs).toEqual(["Library"]);
  });

  it("matches the SDK default case-insensitively", () => {
    const status = classifyProperty({
      definition: definition("GeneratePackageOnBuild"),
      declaration: { state: "none" },
      evaluated: "False",
      sdkDefault: "false",
    });
    expect(status.origin).toBe("default");
  });

  it("is editable when MSBuild reports nothing at all for the property", () => {
    const status = classifyProperty({
      definition: definition("Authors"),
      declaration: { state: "none" },
      evaluated: "",
    });
    expect(status.origin).toBe("default");
    expect(status.editable).toBe(true);
  });

  it("stays locked while MSBuild has not answered", () => {
    const status = classifyProperty({ definition: definition("Nullable"), declaration: { state: "none" } });
    expect(status.origin).toBe("unknown");
    expect(status.editable).toBe(false);
    expect(status.canOverride).toBe(true);
    expect(status.note ?? "").toMatch(/Not verified/);
  });
});

describe("sdkDefaultFor", () => {
  it("makes OutputType depend on the SDK", () => {
    const outputType = definition("OutputType");
    expect(sdkDefaultFor(outputType, "Microsoft.NET.Sdk")).toBe("Library");
    expect(sdkDefaultFor(outputType, "Microsoft.NET.Sdk.Web")).toBe("Exe");
    expect(sdkDefaultFor(outputType, "Microsoft.NET.Sdk.Worker")).toBe("Exe");
    expect(sdkDefaultFor(outputType, undefined)).toBe("Library");
  });

  it("passes other properties' declared defaults through", () => {
    expect(sdkDefaultFor(definition("TreatWarningsAsErrors"), "Microsoft.NET.Sdk.Web")).toBe("false");
    expect(sdkDefaultFor(definition("Authors"), "Microsoft.NET.Sdk")).toBe(undefined);
  });
});
