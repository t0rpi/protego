/**
 * Keeps one long value in a store that only takes short ones.
 *
 * Why: on the installed app the signed-in session has to survive the
 * app being closed, and it belongs in the phone's protected storage
 * (Android Keystore, iOS Keychain). That storage takes about 2 KB per
 * entry; a session is longer. So the value is cut into pieces:
 *
 *   <key>.n      how many pieces there are
 *   <key>.0 …    the pieces, in order
 *
 * The pieces are written first and the count last, so a write that is
 * cut short leaves the old count pointing at pieces that no longer fit
 * together only if the app dies mid-write; a read that finds a piece
 * missing answers "nothing stored" (the person signs in again) rather
 * than handing back half a value.
 */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/**
 * 600 UTF-16 units are at most 1800 bytes in UTF-8, under the 2048
 * bytes the phone's protected storage takes per entry.
 */
export const DEFAULT_CHUNK_UNITS = 600;

/** The value in pieces of at most `size` units, never splitting a pair of surrogates. */
export function splitIntoChunks(value: string, size: number = DEFAULT_CHUNK_UNITS): string[] {
  if (size < 2) throw new Error("splitIntoChunks: size must be at least 2");
  const chunks: string[] = [];
  let start = 0;
  while (start < value.length) {
    let end = Math.min(start + size, value.length);
    if (end < value.length) {
      const last = value.charCodeAt(end - 1);
      // A high surrogate at the edge goes with its other half, into the next piece.
      if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    }
    chunks.push(value.slice(start, end));
    start = end;
  }
  return chunks;
}

export function createChunkedStorage(
  store: KeyValueStore,
  size: number = DEFAULT_CHUNK_UNITS
): KeyValueStore {
  const countKey = (key: string) => `${key}.n`;
  const chunkKey = (key: string, index: number) => `${key}.${index}`;

  async function storedCount(key: string): Promise<number> {
    const raw = await store.getItem(countKey(key));
    const count = raw === null ? 0 : Number.parseInt(raw, 10);
    return Number.isInteger(count) && count > 0 ? count : 0;
  }

  return {
    async getItem(key) {
      const count = await storedCount(key);
      if (count === 0) return null;
      const pieces: string[] = [];
      for (let index = 0; index < count; index += 1) {
        const piece = await store.getItem(chunkKey(key, index));
        if (piece === null) return null;
        pieces.push(piece);
      }
      return pieces.join("");
    },

    async setItem(key, value) {
      const before = await storedCount(key);
      const chunks = splitIntoChunks(value, size);
      for (let index = 0; index < chunks.length; index += 1) {
        await store.setItem(chunkKey(key, index), chunks[index] as string);
      }
      await store.setItem(countKey(key), String(chunks.length));
      // Pieces left over from a longer value that was there before.
      for (let index = chunks.length; index < before; index += 1) {
        await store.removeItem(chunkKey(key, index));
      }
    },

    async removeItem(key) {
      const count = await storedCount(key);
      // The count first: from here on a read finds nothing.
      await store.removeItem(countKey(key));
      for (let index = 0; index < count; index += 1) {
        await store.removeItem(chunkKey(key, index));
      }
    },
  };
}
