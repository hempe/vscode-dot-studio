// codemod.com's jest/vitest codemod: https://github.com/codemod-com/codemod-registry (codemods/jest/vitest)
// Copyright 2023 Caartaa, Inc. Licensed under the Apache License, Version 2.0 (SPDX: Apache-2.0); the licence text is in
// LICENSE-codemod-registry next to this file, or at http://www.apache.org/licenses/LICENSE-2.0. The repository has no NOTICE file.
// Modified: its src/ bundled into this one CommonJS file for jscodeshift, and default-exports.ts patched so that it no longer loads
// the mocked module (the line marked "patched"). Used by convert.sh; a development tool, not shipped with the extension.
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// ../codemod-src/src/index.ts
var index_exports = {};
__export(index_exports, {
  default: () => transform
});
module.exports = __toCommonJS(index_exports);

// ../codemod-src/src/get-api-calls.ts
var jestGlobalApis = [
  "afterAll",
  "afterEach",
  "beforeAll",
  "beforeEach",
  "describe",
  "test",
  "it",
  "fit",
  "expect"
];
var testApiProps = ["concurrent", "each", "only", "skip", "todo", "failing"];
var jestGlobalApiProps = {
  describe: ["each", "only", "skip"],
  fit: ["each", "failing"],
  it: testApiProps,
  test: testApiProps
};
var jestToVitestApiMap = {
  fit: "it",
  jest: "vi"
};
var getApisFromMemberExpression = (root, j) => {
  const apisFromMemberExpression = [];
  for (const [jestApi, jestApiProps] of Object.entries(jestGlobalApiProps)) {
    const propNamesList = root.find(j.MemberExpression, {
      object: { name: jestApi },
      property: { type: "Identifier" }
    }).nodes().map(
      (node) => j.Identifier.check(node.property) && node.property.name
    ).filter(Boolean);
    const propNames = [...new Set(propNamesList)];
    for (const propName of propNames) {
      if (jestApiProps.includes(propName)) {
        apisFromMemberExpression.push(
          jestToVitestApiMap[jestApi] ?? jestApi
        );
        break;
      }
    }
  }
  const jestObjectName = "jest";
  const jestObjectApiCalls = root.find(j.MemberExpression, {
    object: { name: jestObjectName },
    property: { type: "Identifier" }
  }).filter(
    (path) => j.Identifier.check(path.node.property) && path.node.property.name !== "disableAutomock"
  );
  if (jestObjectApiCalls.length) {
    apisFromMemberExpression.push(
      jestToVitestApiMap[jestObjectName] ?? jestObjectName
    );
  }
  return apisFromMemberExpression;
};
var getApisFromCallExpression = (root, j) => {
  const apisFromCallExpression = [];
  for (const jestGlobalApi of jestGlobalApis) {
    const calls = root.find(j.CallExpression, {
      callee: { name: jestGlobalApi }
    });
    if (calls.length > 0) {
      apisFromCallExpression.push(
        jestGlobalApi !== "fit" ? jestGlobalApi : "it"
      );
    }
  }
  return apisFromCallExpression;
};

// ../codemod-src/src/import.ts
var addImport = (root, j, declaration) => {
  const existingImports = root.find(j.ImportDeclaration);
  if (existingImports.length > 0) {
    const firstImport = existingImports.at(0);
    const firstImportNode = firstImport.nodes()[0];
    if (firstImportNode?.comments) {
      declaration.comments = firstImportNode.comments;
      firstImportNode.comments = null;
    }
    firstImport.insertBefore(declaration);
    return;
  }
  const firstNode = root.find(j.Program).get("body", 0).node;
  const { comments } = firstNode;
  if (comments?.length) {
    const comment = comments[0];
    if ((comment.type === "Block" || comment.type === "CommentBlock") && !comment.value.startsWith("*")) {
      declaration.comments = comments;
      firstNode.comments = null;
    }
  }
  root.get("program", "body").unshift(declaration);
};

// ../codemod-src/src/replace-api.ts
var jestFailsApisName = "failing";
var vitestFailsApisName = "fails";
var replaceTestApiFailing = (root, j) => {
  for (const testApiName of ["it", "test"]) {
    root.find(j.MemberExpression, {
      object: { type: "Identifier", name: testApiName },
      property: { type: "Identifier", name: jestFailsApisName }
    }).forEach((path) => {
      path.node.property.name = vitestFailsApisName;
    });
    for (const testApiModifierName of ["only", "skip"]) {
      root.find(j.MemberExpression, {
        object: {
          object: { type: "Identifier", name: testApiName },
          property: {
            type: "Identifier",
            name: testApiModifierName
          }
        },
        property: { type: "Identifier", name: jestFailsApisName }
      }).forEach((path) => {
        path.node.property.name = vitestFailsApisName;
      });
    }
  }
};
var replaceTestApiFit = (root, j) => {
  const jestApiName = "fit";
  const vitestApiObject = j.memberExpression(
    j.identifier("it"),
    j.identifier("only")
  );
  root.find(j.CallExpression, {
    callee: { type: "Identifier", name: jestApiName }
  }).forEach((path) => {
    path.node.callee = vitestApiObject;
  });
  for (const fitModifierName of ["each", "failing"]) {
    root.find(j.MemberExpression, {
      object: { type: "Identifier", name: jestApiName },
      property: { type: "Identifier", name: fitModifierName }
    }).forEach((path) => {
      path.node.object = vitestApiObject;
    });
  }
};

// ../codemod-src/src/factory-func.ts
var addFactoryFunctionToMock = (root, j) => {
  root.find(j.CallExpression, {
    callee: {
      object: { type: "Identifier", name: "jest" },
      property: { type: "Identifier", name: "setMock" }
    }
  }).forEach((path) => {
    const { arguments: args } = path.value;
    if (args.length < 2) {
      return;
    }
    const moduleExport = args[1];
    if (moduleExport.type !== "ObjectExpression") {
      return;
    }
    args[1] = j.arrowFunctionExpression([], moduleExport);
  });
};

// ../codemod-src/src/default-exports.ts
var import_path = require("path");
var updateDefaultExportMocks = (root, j, filePath) => {
  root.find(j.CallExpression, {
    callee: {
      type: "MemberExpression",
      object: { type: "Identifier", name: "jest" },
      property: { type: "Identifier" }
    }
  }).filter((path) => {
    const { callee } = path.value;
    if (!j.MemberExpression.check(callee) || !j.Identifier.check(callee.property)) {
      return false;
    }
    return ["mock", "setMock"].includes(callee.property.name);
  }).forEach((path) => {
    const { arguments: args } = path.value;
    if (args.length < 2) {
      return;
    }
    const [moduleName, mock] = args;
    if (mock.type !== "ArrowFunctionExpression" && mock.type !== "FunctionExpression") {
      return;
    }
    if (moduleName.type !== "Literal" && moduleName.type !== "StringLiteral") {
      return;
    }
    const modulePath = (0, import_path.resolve)(
      (0, import_path.join)((0, import_path.dirname)(filePath), moduleName.value)
    );
    const module2 = {}; // patched: never load the mocked module; our modules (TS ES modules, node built-ins, the virtual vscode) all export objects
    if (typeof module2 === "object") {
      return;
    }
    if (mock.type === "ArrowFunctionExpression") {
      const mockBody2 = mock.body;
      if (mockBody2.type === "ObjectExpression" && mockBody2.properties.map((p) => {
        if (!j.ObjectProperty.check(p) || !j.Identifier.check(p.key)) {
          return;
        }
        return p.key.name;
      }).filter(Boolean).includes("default")) {
        return;
      }
      if (mockBody2.type !== "BlockStatement") {
        mock.body = j.objectExpression([
          j.property("init", j.identifier("default"), mockBody2)
        ]);
        return;
      }
    }
    if (!j.FunctionExpression.check(mock) && !j.ArrowFunctionExpression.check(mock)) {
      return;
    }
    const mockBody = mock.body;
    if (!j.BlockStatement.check(mockBody)) {
      return;
    }
    const returnStatement = mockBody.body[mockBody.body.length - 1];
    if (returnStatement.type === "ReturnStatement") {
      const returnArgument = returnStatement.argument;
      if (returnArgument) {
        if (returnArgument.type === "ObjectExpression" && returnArgument.properties.map((p) => {
          if (!j.ObjectProperty.check(p) || !j.Identifier.check(p.key)) {
            return;
          }
          return p.key.name;
        }).filter(Boolean).includes("default")) {
          return;
        }
        returnStatement.argument = j.objectExpression([
          j.property(
            "init",
            j.identifier("default"),
            returnArgument
          )
        ]);
      }
    }
  });
};

// ../codemod-src/src/jest-vi.ts
var apiNamesRecord = {
  createMockFromModule: "importMock",
  deepUnmock: "unmock",
  genMockFromModule: "importMock",
  requireActual: "importActual",
  requireMock: "importMock",
  setMock: "mock"
};
var apiNamesToMakeAsync = [
  "genMockFromModule",
  "createMockFromModule",
  "requireActual",
  "requireMock"
];
var replaceJestObjectWithVi = (root, j) => {
  root.find(j.MemberExpression, {
    object: { type: "Identifier", name: "jest" }
  }).forEach((path) => {
    if (!j.Identifier.check(path.node.property)) {
      return;
    }
    const propertyName = path.node.property.name;
    if (propertyName === "enableAutomock") {
      throw new Error(
        `The automocking API "${propertyName}" is not supported in vitest.
See https://vitest.dev/guide/migration.html`
      );
    }
    if (propertyName === "disableAutomock") {
      j(path.parentPath).remove();
      return;
    }
    if (apiNamesRecord[propertyName]) {
      path.node.property.name = apiNamesRecord[propertyName];
    }
    if (apiNamesToMakeAsync.includes(propertyName)) {
      j(path.parentPath).replaceWith(
        (path2) => j.awaitExpression(path2.value)
      );
      let parentPath = path.parentPath;
      while (!["FunctionExpression", "ArrowFunctionExpression"].includes(
        parentPath.value.type
      )) {
        parentPath = parentPath.parentPath;
      }
      parentPath.value.async = true;
    }
    path.node.object = j.identifier("vi");
  });
};

// ../codemod-src/src/index.ts
function transform(file, api) {
  if (file.path.endsWith(".snap")) {
    return file.source.replace("Array [", "[").replace("Object {", "{");
  }
  const j = api.jscodeshift;
  const root = j(file.source);
  const apisFromCallExpression = getApisFromCallExpression(root, j);
  const apisFromMemberExpression = getApisFromMemberExpression(root, j);
  const vitestApis = [
    .../* @__PURE__ */ new Set([...apisFromCallExpression, ...apisFromMemberExpression])
  ];
  if (vitestApis.length) {
    vitestApis.sort();
    const importSpecifiers = vitestApis.map(
      (apiName) => j.importSpecifier(j.identifier(apiName))
    );
    const importDeclaration = j.importDeclaration(
      importSpecifiers,
      j.stringLiteral("vitest")
    );
    addImport(root, j, importDeclaration);
  }
  replaceTestApiFit(root, j);
  replaceTestApiFailing(root, j);
  addFactoryFunctionToMock(root, j);
  updateDefaultExportMocks(root, j, file.path);
  replaceJestObjectWithVi(root, j);
  root.find(j.ImportDeclaration, {
    source: { value: "@jest/globals" }
  }).remove();
  return root.toSource();
}
/*! @license
MIT License

Copyright (c) 2023 Trivikram Kamat

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
