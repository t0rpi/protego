/**
 * Two doors into the same web app (founder decision, 2026-12-10).
 *
 * The product has always described two apps, one for clients and one
 * for agents (MASTERPROMPT section 5, A and B). The code is one app
 * that picks its screens by the account's role, and until now both
 * kinds of people signed in at the same address. They now each have
 * their own: `app.<domain>` for clients, `agent.<domain>` for agents.
 * Same build behind both; the address says who it is for.
 *
 * This is a courtesy and a clarity rule, not the access control: what
 * an account may read or do is decided by the database's row-level
 * rules, whatever door it came through.
 */
export type Audience = "client" | "agent" | "any";

/**
 * Who an address of the web app is for, from its first label:
 * "agent." is the agents' door, "app." and "client." the clients'
 * ("client." is the local development name). Anything else - a bare
 * localhost, a preview address, the installed app - is for both, as
 * before.
 */
export function audienceForHost(hostname: string): Audience {
  const first = hostname.trim().toLowerCase().split(".")[0];
  if (first === "agent") return "agent";
  if (first === "app" || first === "client") return "client";
  return "any";
}

/**
 * The address of the other door, for sending someone to the right one.
 * Keeps the rest of the address and the port: "app.protegoapp.ro" <->
 * "agent.protegoapp.ro", "client.localhost:8081" <-> "agent.localhost:8081".
 * Null when this address is not one of the two doors.
 */
export function entranceHost(host: string, to: "client" | "agent"): string | null {
  const trimmed = host.trim().toLowerCase();
  const dot = trimmed.indexOf(".");
  if (dot === -1) return null;
  const first = trimmed.slice(0, dot);
  const rest = trimmed.slice(dot + 1);
  if (first !== "agent" && first !== "app" && first !== "client") return null;
  if (to === "agent") return `agent.${rest}`;
  // On a development machine the clients' door is "client.localhost".
  const clientLabel = first === "client" || rest.startsWith("localhost") ? "client" : "app";
  return `${clientLabel}.${rest}`;
}

export type EntranceVerdict =
  | { allowed: true }
  | {
      allowed: false;
      /** What kind of account knocked at the wrong door. */
      accountKind: "agent" | "client" | "staff";
    };

/**
 * Whether an account belongs at this door.
 *
 * - A door for both lets everyone in.
 * - An account whose role is not known (the lookup failed, no network)
 *   is let in: nobody is locked out of their app by a failed question.
 * - The clients' door turns away agent accounts only. A dispatcher or
 *   an admin opening it sees the client app, as before.
 * - The agents' door lets in agent accounts only.
 */
export function entranceVerdict(audience: Audience, role: string | null | undefined): EntranceVerdict {
  if (audience === "any" || !role) return { allowed: true };
  if (audience === "client") {
    return role === "agent" ? { allowed: false, accountKind: "agent" } : { allowed: true };
  }
  if (role === "agent") return { allowed: true };
  return { allowed: false, accountKind: role === "client" ? "client" : "staff" };
}

/**
 * Which door an installed app is. There are two apps built from the
 * same code, "PROTEGO" for clients and "PROTEGO Agent" for agents
 * (decision of 2026-12-28), and the build says which one it is. A build
 * that says nothing, or something else, is one door for both, as on a
 * developer's machine.
 */
export function audienceForBuild(setting: string | null | undefined): Audience {
  const said = (setting ?? "").trim().toLowerCase();
  return said === "client" || said === "agent" ? said : "any";
}
