import { describe, expect, it } from "vitest";
import {
  IDENTITY_REFUSAL_REASONS,
  identityPhotoPath,
  identityState,
  mayCompleteBooking,
  photoFileExtension,
} from "./identity";

describe("identityState", () => {
  it("an approved account is verified whatever its requests say", () => {
    expect(identityState(2, null)).toBe("verified");
    expect(identityState(2, { status: "rejected" })).toBe("verified");
    expect(identityState(2, { status: "pending" })).toBe("verified");
  });

  it("nothing sent is none, also when the level is not known", () => {
    expect(identityState(1, null)).toBe("none");
    expect(identityState(null, null)).toBe("none");
    expect(identityState(undefined, undefined)).toBe("none");
  });

  it("the newest request says pending or rejected", () => {
    expect(identityState(1, { status: "pending" })).toBe("pending");
    expect(identityState(1, { status: "rejected" })).toBe("rejected");
  });

  it("an approved request on an account below the level is asked again", () => {
    expect(identityState(1, { status: "approved" })).toBe("none");
  });

  it("a status it does not know is nothing sent", () => {
    expect(identityState(1, { status: "something-new" })).toBe("none");
  });
});

describe("mayCompleteBooking", () => {
  it("a verified client may send any booking", () => {
    expect(mayCompleteBooking("verified", false)).toBe(true);
    expect(mayCompleteBooking("verified", true)).toBe(true);
  });

  it("money is not held while the photos wait for a decision", () => {
    expect(mayCompleteBooking("pending", false)).toBe(false);
  });

  it("a known threat goes to the dispatcher once the photos are sent", () => {
    expect(mayCompleteBooking("pending", true)).toBe(true);
  });

  it("nothing is sent with no photos, or with refused ones", () => {
    for (const first of [false, true]) {
      expect(mayCompleteBooking("none", first)).toBe(false);
      expect(mayCompleteBooking("rejected", first)).toBe(false);
    }
  });
});

describe("photoFileExtension", () => {
  it("names the usual kinds", () => {
    expect(photoFileExtension("image/jpeg")).toBe("jpg");
    expect(photoFileExtension("image/png")).toBe("png");
    expect(photoFileExtension("image/webp")).toBe("webp");
    expect(photoFileExtension("image/heic")).toBe("heic");
  });

  it("reads past capitals and parameters", () => {
    expect(photoFileExtension("IMAGE/JPEG")).toBe("jpg");
    expect(photoFileExtension("image/png; charset=binary")).toBe("png");
  });

  it("calls anything else jpg", () => {
    expect(photoFileExtension(null)).toBe("jpg");
    expect(photoFileExtension(undefined)).toBe("jpg");
    expect(photoFileExtension("")).toBe("jpg");
    expect(photoFileExtension("application/octet-stream")).toBe("jpg");
  });
});

describe("identityPhotoPath", () => {
  const user = "00000000-0000-4000-8000-000000000001";

  it("is the client's folder, what the photo is of, a time and an ending", () => {
    expect(identityPhotoPath(user, "idCard", "image/jpeg", 1700000000000)).toBe(
      `${user}/id-card-1700000000000.jpg`
    );
    expect(identityPhotoPath(user, "selfie", "image/png", 5)).toBe(`${user}/selfie-5.png`);
  });

  it("never carries the photo's address: one folder, one file name, no odd characters", () => {
    const path = identityPhotoPath(user, "selfie", undefined, 42);
    expect(path.split("/")).toHaveLength(2);
    expect(path).toMatch(/^[0-9a-f-]{36}\/(id-card|selfie)-\d+\.[a-z]+$/);
  });
});

describe("IDENTITY_REFUSAL_REASONS", () => {
  it("are whole sentences the client can read", () => {
    expect(IDENTITY_REFUSAL_REASONS.length).toBeGreaterThanOrEqual(4);
    for (const reason of IDENTITY_REFUSAL_REASONS) {
      expect(reason.endsWith(".")).toBe(true);
      expect(reason.length).toBeGreaterThan(15);
    }
  });
});
