export { createSupabaseClient } from "./client";
export type { ProtegoClientOptions, ProtegoSupabaseClient } from "./client";
export { createChunkedStorage, DEFAULT_CHUNK_UNITS, splitIntoChunks } from "./chunked-storage";
export type { KeyValueStore } from "./chunked-storage";
export type { Database, Json } from "./database.types";
export type { Session, User } from "@supabase/supabase-js";
