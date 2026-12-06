// Netlify Blobs storage, shared by the libraries (each one can replace it in tests).
import { getStore } from "@netlify/blobs"

export type Store = {
  get(key: string, opts: { type: "json" }): Promise<any>
  setJSON(key: string, value: unknown, opts?: { onlyIfMatch?: string; onlyIfNew?: boolean }): Promise<{ modified?: boolean } | void>
  getWithMetadata?(key: string, opts: { type: "json" }): Promise<{ data: any; etag?: string } | null>
  delete(key: string): Promise<unknown>
  list(opts?: { prefix?: string }): Promise<{ blobs: { key: string }[] }>
}

export const blobStore = (name: string) => getStore({ name, consistency: "strong" }) as unknown as Store
