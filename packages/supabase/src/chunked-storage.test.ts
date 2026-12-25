import { describe, expect, it } from "vitest";
import {
  createChunkedStorage,
  DEFAULT_CHUNK_UNITS,
  splitIntoChunks,
  type KeyValueStore,
} from "./chunked-storage";

/** A store like the phone's protected storage: refuses an entry over 2048 bytes. */
function phoneStore() {
  const entries = new Map<string, string>();
  const store: KeyValueStore = {
    async getItem(key) {
      return entries.has(key) ? (entries.get(key) as string) : null;
    },
    async setItem(key, value) {
      if (new TextEncoder().encode(value).length > 2048) throw new Error(`entry too long: ${key}`);
      entries.set(key, value);
    },
    async removeItem(key) {
      entries.delete(key);
    },
  };
  return { entries, store };
}

const KEY = "sb-ci-auth-token";
const session = (length: number) =>
  JSON.stringify({ access_token: "a".repeat(length), refresh_token: "r" });

describe("splitIntoChunks", () => {
  it("cuts a long value into pieces that join back into it", () => {
    const value = "x".repeat(1500);
    const chunks = splitIntoChunks(value, 600);
    expect(chunks.map((chunk) => chunk.length)).toEqual([600, 600, 300]);
    expect(chunks.join("")).toBe(value);
  });

  it("gives one piece for a short value and none for an empty one", () => {
    expect(splitIntoChunks("abc", 600)).toEqual(["abc"]);
    expect(splitIntoChunks("", 600)).toEqual([]);
  });

  it("never separates the two halves of one character", () => {
    const value = "a".repeat(599) + "😀" + "b".repeat(10);
    const chunks = splitIntoChunks(value, 600);
    expect(chunks[0]).toBe("a".repeat(599));
    expect(chunks[1]?.startsWith("😀")).toBe(true);
    expect(chunks.join("")).toBe(value);
  });

  it("keeps every piece under the phone's limit, whatever the letters", () => {
    const value = "ș".repeat(5000) + "€".repeat(5000) + "😀".repeat(2000);
    for (const chunk of splitIntoChunks(value, DEFAULT_CHUNK_UNITS)) {
      expect(new TextEncoder().encode(chunk).length).toBeLessThanOrEqual(2048);
    }
  });
});

describe("createChunkedStorage", () => {
  it("stores a session longer than one entry and reads it back whole", async () => {
    const { entries, store } = phoneStore();
    const storage = createChunkedStorage(store);
    const value = session(6000);
    await storage.setItem(KEY, value);
    expect(await storage.getItem(KEY)).toBe(value);
    expect(entries.get(`${KEY}.n`)).toBe("11");
    expect(entries.has(KEY)).toBe(false);
  });

  it("answers nothing for a key that was never written", async () => {
    const storage = createChunkedStorage(phoneStore().store);
    expect(await storage.getItem(KEY)).toBeNull();
  });

  it("a shorter value written over a longer one leaves no old pieces behind", async () => {
    const { entries, store } = phoneStore();
    const storage = createChunkedStorage(store);
    await storage.setItem(KEY, session(6000));
    await storage.setItem(KEY, session(100));
    expect(await storage.getItem(KEY)).toBe(session(100));
    expect([...entries.keys()].sort()).toEqual([`${KEY}.0`, `${KEY}.n`]);
  });

  it("removing leaves nothing of it", async () => {
    const { entries, store } = phoneStore();
    const storage = createChunkedStorage(store);
    await storage.setItem(KEY, session(3000));
    await storage.removeItem(KEY);
    expect(await storage.getItem(KEY)).toBeNull();
    expect(entries.size).toBe(0);
  });

  it("a missing piece reads as nothing stored, not as half a session", async () => {
    const { entries, store } = phoneStore();
    const storage = createChunkedStorage(store);
    await storage.setItem(KEY, session(3000));
    entries.delete(`${KEY}.2`);
    expect(await storage.getItem(KEY)).toBeNull();
  });

  it("a count that is not a number reads as nothing stored", async () => {
    const { entries, store } = phoneStore();
    entries.set(`${KEY}.n`, "many");
    expect(await createChunkedStorage(store).getItem(KEY)).toBeNull();
  });

  it("two keys do not touch each other", async () => {
    const { store } = phoneStore();
    const storage = createChunkedStorage(store);
    await storage.setItem(KEY, session(2000));
    await storage.setItem(`${KEY}-code-verifier`, "verifier");
    await storage.removeItem(`${KEY}-code-verifier`);
    expect(await storage.getItem(KEY)).toBe(session(2000));
  });

  it("keeps names with diacritics and emoji as they are", async () => {
    const storage = createChunkedStorage(phoneStore().store);
    const value = JSON.stringify({ name: "Ștefan Țîrlea 😀".repeat(200) });
    await storage.setItem(KEY, value);
    expect(await storage.getItem(KEY)).toBe(value);
  });

  it("a store that fails says so; the write is not swallowed", async () => {
    const failing: KeyValueStore = {
      getItem: async () => null,
      setItem: async () => {
        throw new Error("storage is locked");
      },
      removeItem: async () => undefined,
    };
    await expect(createChunkedStorage(failing).setItem(KEY, "value")).rejects.toThrow(
      "storage is locked"
    );
  });
});
