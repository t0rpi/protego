import { describe, expect, it } from "vitest";
import {
  CERTIFICATE_NUMBER_MAX,
  CERTIFICATE_SERIES_MAX,
  certificateEntryProblem,
  isCertificateRefusal,
  verifiedCertificate,
} from "./certificate";

describe("verifiedCertificate", () => {
  it("shows a certificate that has both its series and its number", () => {
    expect(verifiedCertificate(" AB ", " 123456 ")).toEqual({ series: "AB", number: "123456" });
  });

  it("shows nothing for half a certificate", () => {
    expect(verifiedCertificate("AB", null)).toBeNull();
    expect(verifiedCertificate(null, "123456")).toBeNull();
    expect(verifiedCertificate("AB", "   ")).toBeNull();
    expect(verifiedCertificate("", "123456")).toBeNull();
  });

  it("shows nothing when there is none", () => {
    expect(verifiedCertificate(null, null)).toBeNull();
    expect(verifiedCertificate(undefined, undefined)).toBeNull();
  });
});

describe("certificateEntryProblem", () => {
  it("accepts a series and a number", () => {
    expect(certificateEntryProblem("AB", "123456")).toBeNull();
    expect(certificateEntryProblem("  AB ", " 123456 ")).toBeNull();
  });

  it("asks for the part that is missing", () => {
    expect(certificateEntryProblem("", "123456")).toBe("series_missing");
    expect(certificateEntryProblem("   ", "123456")).toBe("series_missing");
    expect(certificateEntryProblem("AB", "")).toBe("number_missing");
    expect(certificateEntryProblem("AB", "  ")).toBe("number_missing");
  });

  it("refuses what the record could not hold", () => {
    expect(certificateEntryProblem("S".repeat(CERTIFICATE_SERIES_MAX), "1")).toBeNull();
    expect(certificateEntryProblem("S".repeat(CERTIFICATE_SERIES_MAX + 1), "1")).toBe("series_too_long");
    expect(certificateEntryProblem("AB", "1".repeat(CERTIFICATE_NUMBER_MAX))).toBeNull();
    expect(certificateEntryProblem("AB", "1".repeat(CERTIFICATE_NUMBER_MAX + 1))).toBe("number_too_long");
  });

  it("measures the length without the spaces around", () => {
    expect(certificateEntryProblem(` ${"S".repeat(CERTIFICATE_SERIES_MAX)} `, "1")).toBeNull();
  });
});

describe("isCertificateRefusal", () => {
  it("recognises the refusal by its code or by its text", () => {
    expect(isCertificateRefusal({ code: "PT004", message: "anything" })).toBe(true);
    expect(isCertificateRefusal({ code: "P0001", message: "no_verified_certificate: agent x" })).toBe(true);
  });

  it("does not take another refusal for it", () => {
    expect(isCertificateRefusal({ code: "PT003", message: "offer_taken: another agent" })).toBe(false);
    expect(isCertificateRefusal({ code: "PT002", message: "no_valid_hold" })).toBe(false);
    expect(isCertificateRefusal({ message: null })).toBe(false);
    expect(isCertificateRefusal(null)).toBe(false);
    expect(isCertificateRefusal(undefined)).toBe(false);
  });
});
