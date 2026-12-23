import { describe, expect, it } from "vitest";
import { describeTextCase } from "../web/src/pages/projects/httpTests/textCase";

describe("text case descriptions", () => {
  it("shows the actual request and expected checks without exposing headers or body", () => {
    const text = describeTextCase("Update profile", {
      method: "PATCH", url: "https://api.example.test/users/1",
      headers: [{ name: "Authorization", value: "Bearer secret-value" }],
      body: '{"password":"secret-value"}',
    }, [{ on: "status", value: "200" }, { on: "json", path: "id", is: "present" }]);
    expect(text).toContain("1. Send a PATCH request to https://api.example.test/users/1.");
    expect(text).toContain("Status is 200");
    expect(text).toContain("Expected result");
    expect(text).not.toContain("secret-value");
  });
});
