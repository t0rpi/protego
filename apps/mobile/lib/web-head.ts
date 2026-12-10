import { Platform } from "react-native";
import { audienceForHost } from "@protego/domain";

/**
 * What a phone's browser needs in order to put the web app on the home
 * screen with its own icon and name, and to open it from there without
 * the browser's bars ("Adaugă pe ecranul principal"). Until the
 * installed app exists (treapta 2) this is how a tester keeps PROTEGO
 * at hand.
 *
 * The tags are added from here, at boot, instead of from an HTML
 * template: the single-page export writes its own index.html, and the
 * browsers read these tags from the live page when the person asks to
 * add it. The files they point to are in apps/mobile/public, which the
 * export copies to the site's root. The icon is the design's own
 * (design/claude-design-export/design/assets/app-icon.svg), rendered
 * to PNG.
 */
export function installWebHead(): void {
  if (Platform.OS !== "web" || typeof document === "undefined") return;
  if (document.querySelector('link[rel="manifest"]')) return;

  const add = (tag: "link" | "meta", attributes: Record<string, string>) => {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    document.head.appendChild(element);
  };

  // At the agents' door the home-screen icon is named "PROTEGO Agent",
  // so someone who is both a client and an agent can tell the two apart.
  const forAgents = audienceForHost(window.location.hostname) === "agent";
  add("link", { rel: "manifest", href: forAgents ? "/manifest-agent.json" : "/manifest.json" });
  // The browser tab: the wolf alone, drawn for small sizes (the design's
  // favicon.svg). The PNG stays for browsers that do not take an SVG icon.
  add("link", { rel: "icon", type: "image/png", href: "/icon-192.png" });
  add("link", { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" });
  add("link", { rel: "apple-touch-icon", href: "/apple-touch-icon.png" });
  add("meta", { name: "theme-color", content: "#0B0C0E" });
  add("meta", { name: "mobile-web-app-capable", content: "yes" });
  add("meta", { name: "apple-mobile-web-app-capable", content: "yes" });
  add("meta", { name: "apple-mobile-web-app-status-bar-style", content: "black" });
  add("meta", { name: "apple-mobile-web-app-title", content: forAgents ? "PROTEGO Agent" : "PROTEGO" });
  // The browser tab says whose door it is too. Nothing else in the app
  // sets the page title, so once is enough.
  if (forAgents) document.title = "PROTEGO Agent";
}
