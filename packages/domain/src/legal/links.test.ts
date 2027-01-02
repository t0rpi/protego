import { describe, expect, it } from "vitest";
import { ACCOUNT_DELETION_URL, canAskToAcceptDocuments, legalLinks } from "./links";

describe("legalLinks", () => {
  it("keeps the addresses a build was given", () => {
    const links = legalLinks({
      terms: " https://www.protegoapp.ro/termeni.html ",
      privacy: "https://www.protegoapp.ro/confidentialitate.html",
    });
    expect(links.terms).toBe("https://www.protegoapp.ro/termeni.html");
    expect(links.privacy).toBe("https://www.protegoapp.ro/confidentialitate.html");
  });

  it("has no terms and no policy when the build was given none", () => {
    expect(legalLinks({})).toEqual({
      terms: null,
      privacy: null,
      accountDeletion: ACCOUNT_DELETION_URL,
    });
    expect(legalLinks({ terms: "", privacy: "   " }).terms).toBeNull();
    expect(legalLinks({ terms: null, privacy: undefined }).privacy).toBeNull();
  });

  it("does not send a person to anything but an https address", () => {
    for (const bad of [
      "http://www.protegoapp.ro/termeni.html",
      "www.protegoapp.ro/termeni",
      "#",
      "javascript:alert(1)",
      "https://",
      "https://x",
      "mailto:contact@protegoapp.ro",
      "https://www.protegoapp.ro/a b",
    ]) {
      expect(legalLinks({ terms: bad }).terms).toBeNull();
    }
  });

  it("always knows where deleting an account is explained", () => {
    expect(legalLinks({}).accountDeletion).toBe("https://www.protegoapp.ro/stergere-cont.html");
    expect(legalLinks({ accountDeletion: "nothing" }).accountDeletion).toBe(ACCOUNT_DELETION_URL);
    expect(legalLinks({ accountDeletion: "https://example.org/delete" }).accountDeletion).toBe(
      "https://example.org/delete"
    );
  });
});

describe("canAskToAcceptDocuments", () => {
  it("is yes only when both documents can be opened", () => {
    expect(
      canAskToAcceptDocuments(legalLinks({ terms: "https://a.ro/t", privacy: "https://a.ro/p" }))
    ).toBe(true);
    expect(canAskToAcceptDocuments(legalLinks({ terms: "https://a.ro/t" }))).toBe(false);
    expect(canAskToAcceptDocuments(legalLinks({ privacy: "https://a.ro/p" }))).toBe(false);
    expect(canAskToAcceptDocuments(legalLinks({}))).toBe(false);
  });
});
