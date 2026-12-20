import { validBookmark, type Bookmark, type Library } from "./model"

// Keep backup imports strict. For an existing store, isolate unreadable
// records so all other sessions stay usable. Reading never rewrites the store.
function snapshot(raw: unknown) {
  if (!raw || typeof raw !== "object" || !("items" in raw) || !Array.isArray(raw.items)) {
    // Keep an unrecognized root intact even if a new bookmark is saved later.
    return { value: { items: [] }, rejected: [], extra: { recovery: raw } }
  }
  const { items, ...extra } = raw
  const readable: Bookmark[] = []
  const rejected: unknown[] = []
  for (const item of items) {
    if (validBookmark(item)) readable.push(item)
    else rejected.push(item)
  }
  return { value: { items: readable }, rejected, extra }
}

export function bookmarkStorage(data: StoreValue<unknown>, warn: (unreadable: unknown) => void) {
  let revision = -1
  let cached: ReturnType<typeof snapshot>
  let warned = false
  function read() {
    const version = data.Version()
    if (!cached || revision !== version) {
      cached = snapshot(data.Get())
      revision = version
      const { extra, rejected } = cached
      if ("recovery" in extra || rejected.length) {
        if (!warned) {
          warned = true
          warn({ ...extra, items: rejected })
        }
      } else warned = false
    }
    return cached
  }
  return {
    get value(): Library { return read().value },
    set(next: Library) {
      const { rejected, extra } = read()
      data.Set({ ...extra, items: rejected.length ? [...next.items, ...rejected] : next.items })
    },
  }
}
