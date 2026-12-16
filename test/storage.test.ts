// @vitest-environment jsdom
import type { ToastOptions } from "@opencode/plugin/gui"
import { Schema } from "effect"
import { createStore, reconcile } from "solid-js/store"
import { expect, it, vi } from "vitest"
import { Bookmarks, keyOf, LibrarySchema } from "../src/bookmarks"
import { panelOrder } from "../src/order"
import { promptBookmark, sample, session } from "./fixtures"

// Mirror Desktop's in-place reconciliation, including the case where editing
// the list changes a row while a native confirmation dialog is open.
it("preserves batch edits, re-saves and Undo across a reload", () => {
  const decode = Schema.decodeUnknownSync(LibrarySchema)
  const before = { items: [promptBookmark, sample, { ...sample, server: "other" }] }
  const [value, apply] = createStore(decode(structuredClone(before)))
  const set = vi.fn((next: typeof value) => apply(reconcile(next)))
  const events: ToastOptions[] = []
  const bookmarks = new Bookmarks({ value, set }, {
    show(options) { events.push(options); return { dismiss() {} } },
  })
  const current = session()
  const prompt = keyOf(promptBookmark)
  const reply = keyOf(sample)
  try {
    expect(value).toEqual(before)
    bookmarks.startManual(current, "newest")
    bookmarks.move(current, "all", reply, prompt)
    bookmarks.rename(reply, "Keep this")
    bookmarks.togglePin(reply)
    set.mockClear()
    bookmarks.setColors(new Set([prompt, reply]), "cyan")
    expect(set).toHaveBeenCalledOnce()
    const targets = bookmarks.forSession(current).map(item => ({ ...item }))
    bookmarks.remove(prompt)
    bookmarks.add({ ...promptBookmark, savedAt: 999 })
    bookmarks.removeAll(current, targets)
    expect(bookmarks.forSession(current).map(row => row.savedAt)).toEqual([999])
    events.at(-1)!.actions![0].run()
    const reloaded = decode(JSON.parse(JSON.stringify(value)))
    const rows = panelOrder(reloaded.items.filter(row => row.server === current.server.id), "manual", current)
    expect(rows).toEqual([
      { ...sample, title: "Keep this", color: "cyan", pinned: true, manualPosition: 0 },
      { ...promptBookmark, savedAt: 999, manualPosition: 2 },
    ])
    expect(reloaded.items.find(row => row.server === "other")).toEqual(before.items[2])
  } finally { bookmarks.dispose() }
})
