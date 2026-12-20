import { expect, it, vi } from "vitest"
import { bookmarkStorage } from "../src/storage"
import { promptBookmark, sample } from "./fixtures"

function setup(initial: unknown) {
  let raw = initial
  let version = 0
  const data = {
    Version: () => version,
    Get: vi.fn(() => raw),
    Set: vi.fn((next: unknown) => { raw = next; version++ }),
  }
  const warn = vi.fn()
  const store = bookmarkStorage(data as unknown as StoreValue<unknown>, warn)
  return { data, store, warn }
}

it("keeps the original unreadable records across writes and exports only the recovery data", () => {
  const bad = { ...sample, kind: "future-format" }
  const h = setup({ items: [bad, sample, null], schema: 3 })
  expect(h.store.value.items).toEqual([sample])
  expect(h.data.Set).not.toHaveBeenCalled()
  expect(h.warn).toHaveBeenCalledWith({ items: [bad, null], schema: 3 })
  expect(h.store.value).toBe(h.store.value)
  expect(h.data.Get).toHaveBeenCalledOnce()
  h.store.set({ items: [promptBookmark] })
  expect(h.data.Get()).toEqual({ items: [promptBookmark, bad, null], schema: 3 })
  expect(h.store.value.items).toEqual([promptBookmark])
  expect(h.warn).toHaveBeenCalledOnce()
  h.data.Set({ items: [sample] })
  expect(h.store.value.items).toEqual([sample])
  h.store.set({ items: [] })
  expect(h.data.Get()).toEqual({ items: [] })
})

it.each([null, "unexpected", { items: "unreadable" }])("preserves an unrecognized root %j on the next save", raw => {
  const h = setup(raw)
  expect(h.store.value.items).toEqual([])
  expect(h.data.Set).not.toHaveBeenCalled()
  h.store.set({ items: [sample] })
  h.store.set({ items: [promptBookmark] })
  expect(h.data.Get()).toEqual({ items: [promptBookmark], recovery: raw })
  expect(h.warn).toHaveBeenCalledOnce()
})
