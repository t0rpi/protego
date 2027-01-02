/**
 * The documents an app with accounts must put in front of a person:
 * the terms, the privacy policy, and how an account is deleted. Google
 * Play asks for the privacy policy to be linked inside the app as well
 * as on the store page, and a sign-up screen that says "by continuing
 * you accept the Terms and the Privacy Policy" has to let the person
 * read them.
 *
 * The two documents are written with the lawyer and live on the public
 * site; their addresses reach a build as settings. Until they exist a
 * build has none, and then the app must not claim that anything is
 * accepted. The page about deleting an account exists since 2026-12-28.
 */
export const ACCOUNT_DELETION_URL = "https://www.protegoapp.ro/stergere-cont.html";

export interface LegalLinks {
  terms: string | null;
  privacy: string | null;
  accountDeletion: string;
}

/** An address a person can be sent to: https, a host, nothing else accepted. */
function publicAddress(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/[^\s]*)?$/i.test(text)) return null;
  return text;
}

export function legalLinks(settings: {
  terms?: string | null;
  privacy?: string | null;
  accountDeletion?: string | null;
}): LegalLinks {
  return {
    terms: publicAddress(settings.terms),
    privacy: publicAddress(settings.privacy),
    accountDeletion: publicAddress(settings.accountDeletion) ?? ACCOUNT_DELETION_URL,
  };
}

/**
 * Whether a sign-up screen may say "by continuing you accept the Terms
 * and the Privacy Policy": only when both can be opened from it.
 */
export function canAskToAcceptDocuments(links: LegalLinks): boolean {
  return links.terms !== null && links.privacy !== null;
}
