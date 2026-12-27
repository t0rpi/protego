import { describe, expect, it } from "vitest";
import {
  closeAccountProblem,
  closeAccountProblemKey,
  type CloseAccountProblem,
} from "./close-account";

describe("closeAccountProblem", () => {
  it("reads the server's four refusals", () => {
    expect(closeAccountProblem({ error: "open_mission" })).toBe("open_mission");
    expect(closeAccountProblem({ error: "pending_payment" })).toBe("pending_payment");
    expect(closeAccountProblem({ error: "open_alert" })).toBe("open_alert");
    expect(closeAccountProblem({ error: "not_client" })).toBe("not_client");
  });

  it("calls everything else a step to try again", () => {
    expect(closeAccountProblem({ error: "retry" })).toBe("retry");
    expect(closeAccountProblem({ error: "something new" })).toBe("retry");
    expect(closeAccountProblem({ error: 42 })).toBe("retry");
    expect(closeAccountProblem({})).toBe("retry");
    expect(closeAccountProblem(null)).toBe("retry");
    expect(closeAccountProblem(undefined)).toBe("retry");
    expect(closeAccountProblem("open_mission")).toBe("retry");
  });
});

describe("closeAccountProblemKey", () => {
  it("has its own words for each", () => {
    const all: CloseAccountProblem[] = [
      "open_mission",
      "pending_payment",
      "open_alert",
      "not_client",
      "retry",
    ];
    const keys = all.map(closeAccountProblemKey);
    expect(new Set(keys).size).toBe(all.length);
    for (const key of keys) expect(key.startsWith("profile.close")).toBe(true);
  });
});
