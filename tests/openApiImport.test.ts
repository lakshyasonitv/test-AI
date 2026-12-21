import { describe, expect, it } from "vitest";
import { importOpenApi } from "../src/apiTest/http/importers.js";

describe("OpenAPI 3 JSON import", () => {
  it("creates editable drafts from paths and required parameters without copying examples", () => {
    const result = importOpenApi({
      openapi: "3.0.3",
      paths: {
        "/users/{id}": {
          parameters: [{ in: "path", name: "id", required: true }],
          get: {
            parameters: [
              { in: "query", name: "token", required: true, example: "real-secret" },
              { in: "query", name: "optional", required: false },
              { in: "header", name: "X-Request-ID", required: true },
            ],
            responses: { "200": {}, "404": {} },
          },
          patch: { requestBody: { required: true }, responses: { "204": {} } },
        },
      },
    }, "https://api.example.test/v1/");
    expect(result.tests).toHaveLength(2);
    expect(result.tests[0]).toMatchObject({
      title: "GET /users/{id}",
      request: { method: "GET", url: "https://api.example.test/v1/users/{{id}}?token={{token}}", headers: [{ name: "X-Request-ID", value: "{{X-Request-ID}}" }] },
      checks: [{ on: "status", value: "200" }],
    });
    expect(result.vars).toContainEqual({ name: "token", secret: true, value: "" });
    expect(JSON.stringify(result)).not.toContain("real-secret");
    expect(result.tests[1].checks).toEqual([{ on: "status", value: "204" }]);
    expect(result.notes.some((n) => n.includes("bodies"))).toBe(true);
  });

  it("rejects unsupported documents and unsafe base URLs", () => {
    const doc = { openapi: "3.1.0", paths: {} };
    for (const url of ["not a url", "https://user:password@example.test", "https://example.test?token=x", "file:///tmp/a"]) {
      expect(() => importOpenApi(doc, url)).toThrow();
    }
    expect(() => importOpenApi({ swagger: "2.0", paths: {} }, "https://example.test")).toThrow();
  });

  it("does not resolve references and identifies default checks for review", () => {
    const result = importOpenApi({
      openapi: "3.1.0",
      paths: {
        "/users": { get: { parameters: [{ $ref: "https://example.test/params" }], responses: { "4xx": {} } } },
        "//other.test": { get: { responses: { "200": {} } } },
      },
    }, "https://example.test");
    expect(result.tests).toHaveLength(1);
    expect(result.tests[0].checks).toEqual([{ on: "status", value: "2xx" }]);
    expect(result.notes.some((n) => n.includes("Referenced parameters"))).toBe(true);
    expect(result.notes.some((n) => n.includes("no expected result"))).toBe(true);
  });

  it("limits imported operations", () => {
    const paths = Object.fromEntries(Array.from({ length: 205 }, (_, i) => [`/item/${i}`, { get: { responses: { "200": {} } } }]));
    const result = importOpenApi({ openapi: "3.0.3", paths }, "https://example.test");
    expect(result.tests).toHaveLength(200);
    expect(result.notes.some((n) => n.includes("first 200"))).toBe(true);
  });
});
