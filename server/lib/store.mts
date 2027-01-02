// Storage: one JSON file per key, $DATA_DIR/<store>/<key>.json (each library can replace it in tests).
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { dirname, join } from "node:path"
import { env } from "./settings.mts"

export type Store = {
  get(key: string): Promise<any>
  setJSON(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
  list(opts?: { prefix?: string }): Promise<{ blobs: { key: string }[] }>
}

const missing = (e: any) => { if (e?.code !== "ENOENT") throw e }

export function fileStore(name: string): Store {
  const folder = () => {
    if (!env("DATA_DIR")) throw new Error("DATA_DIR is not set")
    return join(env("DATA_DIR"), name)
  }
  // A key is "<name>" or "<folder>/<name>": never a way out of the data folder
  const file = (key: string) => {
    if (!/^[\w-]+(\/[\w-]+)?$/.test(key)) throw new Error("Invalid storage key")
    return join(folder(), key + ".json")
  }
  return {
    get: async (key) => {
      const text = await readFile(file(key), "utf8").catch(missing)
      return text === undefined ? null : JSON.parse(text)
    },
    // Written aside, then put in place in one step: never read half written
    setJSON: async (key, value) => {
      const path = file(key), temporary = `${path}.${randomUUID()}.tmp`
      await mkdir(dirname(path), { recursive: true })
      await writeFile(temporary, JSON.stringify(value), { flush: true })
      await rename(temporary, path)
    },
    delete: (key) => rm(file(key), { force: true }),
    // prefix: "<folder>/", the only form used
    list: async ({ prefix = "" } = {}) => {
      const names = (await readdir(join(folder(), prefix)).catch(missing)) ?? []
      return { blobs: names.filter((n) => n.endsWith(".json")).map((n) => ({ key: prefix + n.slice(0, -5) })) }
    },
  }
}
