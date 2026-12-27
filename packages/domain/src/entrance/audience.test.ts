import { describe, expect, it } from "vitest";
import { audienceForHost, entranceHost, entranceVerdict, audienceForBuild } from "./audience";

describe("audienceForHost", () => {
  it("reads the door from the first label of the address", () => {
    expect(audienceForHost("agent.protegoapp.ro")).toBe("agent");
    expect(audienceForHost("app.protegoapp.ro")).toBe("client");
    expect(audienceForHost("client.localhost")).toBe("client");
    expect(audienceForHost("agent.localhost")).toBe("agent");
    expect(audienceForHost(" Agent.ProtegoApp.ro ")).toBe("agent");
  });

  it("leaves every other address open to both", () => {
    expect(audienceForHost("localhost")).toBe("any");
    expect(audienceForHost("protego-app-nine.vercel.app")).toBe("any");
    expect(audienceForHost("www.protegoapp.ro")).toBe("any");
    expect(audienceForHost("agents.example.com")).toBe("any");
    expect(audienceForHost("")).toBe("any");
  });
});

describe("entranceHost", () => {
  it("names the other door, keeping the rest of the address", () => {
    expect(entranceHost("app.protegoapp.ro", "agent")).toBe("agent.protegoapp.ro");
    expect(entranceHost("agent.protegoapp.ro", "client")).toBe("app.protegoapp.ro");
  });

  it("keeps the port and the local names on a development machine", () => {
    expect(entranceHost("client.localhost:8081", "agent")).toBe("agent.localhost:8081");
    expect(entranceHost("agent.localhost:8081", "client")).toBe("client.localhost:8081");
  });

  it("answers for the door one is already at", () => {
    expect(entranceHost("agent.protegoapp.ro", "agent")).toBe("agent.protegoapp.ro");
    expect(entranceHost("app.protegoapp.ro", "client")).toBe("app.protegoapp.ro");
  });

  it("has no answer for an address that is not one of the two doors", () => {
    expect(entranceHost("localhost:8081", "agent")).toBeNull();
    expect(entranceHost("protego-app-nine.vercel.app", "client")).toBeNull();
  });
});

describe("entranceVerdict", () => {
  it("a door for both lets everyone in", () => {
    for (const role of ["client", "agent", "dispatcher", "admin", null, undefined]) {
      expect(entranceVerdict("any", role)).toEqual({ allowed: true });
    }
  });

  it("the clients' door turns away agent accounts only", () => {
    expect(entranceVerdict("client", "client")).toEqual({ allowed: true });
    expect(entranceVerdict("client", "agent")).toEqual({ allowed: false, accountKind: "agent" });
    expect(entranceVerdict("client", "dispatcher")).toEqual({ allowed: true });
    expect(entranceVerdict("client", "admin")).toEqual({ allowed: true });
  });

  it("the agents' door lets in agent accounts only", () => {
    expect(entranceVerdict("agent", "agent")).toEqual({ allowed: true });
    expect(entranceVerdict("agent", "client")).toEqual({ allowed: false, accountKind: "client" });
    expect(entranceVerdict("agent", "dispatcher")).toEqual({ allowed: false, accountKind: "staff" });
    expect(entranceVerdict("agent", "admin")).toEqual({ allowed: false, accountKind: "staff" });
  });

  it("never locks out an account whose role could not be read", () => {
    expect(entranceVerdict("client", null)).toEqual({ allowed: true });
    expect(entranceVerdict("agent", undefined)).toEqual({ allowed: true });
    expect(entranceVerdict("agent", "")).toEqual({ allowed: true });
  });
});

describe("audienceForBuild", () => {
  it("reads the two apps", () => {
    expect(audienceForBuild("client")).toBe("client");
    expect(audienceForBuild("agent")).toBe("agent");
    expect(audienceForBuild(" Agent ")).toBe("agent");
  });

  it("is one door for both when the build says nothing it knows", () => {
    expect(audienceForBuild(undefined)).toBe("any");
    expect(audienceForBuild(null)).toBe("any");
    expect(audienceForBuild("")).toBe("any");
    expect(audienceForBuild("dispatcher")).toBe("any");
  });
});
