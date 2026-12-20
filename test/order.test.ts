import { describe, expect, it, vi } from "vitest"
import { decodeLibrary, readBackup } from "../src/import"
import { keyOf } from "../src/bookmarks"
import { conversationOrder, defaultView, panelOrder, readView } from "../src/order"
import { library, promptBookmark as prompt, sample as reply, session } from "./fixtures"

const prompt2 = { ...prompt, messageID: "msg_2", partID: "msg_2", savedAt: 130, messageCreatedAt: 3 }
const reply2 = { ...reply, messageID: "msg_3", partID: "msg_3:text:0", savedAt: 129, messageCreatedAt: 4 }
const both = [prompt, reply, prompt2, reply2]

describe("Ordering session bookmarks", () => {
  it("round-trips manual positions, pins and session preferences", () => {
    const decode = decodeLibrary
    const current = { items: [{ ...reply2, pinned: true, manualPosition: 0 }] }
    expect(decode(JSON.parse(JSON.stringify(current)))).toEqual(current)
    const view = { ...defaultView, sort: "manual", compact: true, filter: "response" }
    expect(readView(JSON.parse(JSON.stringify(view)))).toEqual(view)
  })

  it("keeps pins first for each sort without writing to save timestamps or the original array", () => {
    const pin = { ...prompt, pinned: true }
    const items = Object.freeze([reply2, reply, pin, prompt2])
    expect(panelOrder(items, "newest", session())).toEqual([pin, prompt2, reply2, reply])
    expect(panelOrder(items, "oldest", session())).toEqual([pin, reply, reply2, prompt2])
    expect(panelOrder(items, "conversation", session())).toEqual([pin, reply, prompt2, reply2])
    expect(items.map(row => row.savedAt)).toEqual([129, 123, 124, 130])
  })

  it("breaks timestamp ties by timeline order and compares text ordinals numerically", () => {
    const two = { ...reply, partID: "msg_001:text:2" }
    const ten = { ...reply, partID: "msg_001:text:10" }
    const question = { ...prompt, messageID: "msg_z", partID: "msg_z", messageCreatedAt: reply.messageCreatedAt }
    const source = session()
    vi.spyOn(source, "order").mockReturnValue(
      [question.messageID, reply.messageID])
    expect(conversationOrder([ten, two, question], source)).toEqual([question, two, ten])
  })

  it("orders messages by their saved creation times without accessing history for distinct times", () => {
    const source = session()
    const list = vi.spyOn(source, "order")
    const second = { ...reply, partID: "msg_001:text:1" }
    expect(conversationOrder([reply2, second, prompt, reply], source)).toEqual([prompt, reply, second, reply2])
    expect(list).not.toHaveBeenCalled()
  })

  it.each([
    [0, 2, "before", [1, 0, 2, 3]],
    [0, 2, "inside", [1, 2, 0, 3]],
    [0, 3, "after", [1, 2, 3, 0]],
    [3, 0, "before", [3, 0, 1, 2]],
    [3, 1, "inside", [0, 3, 1, 2]],
    [3, 1, "after", [0, 1, 3, 2]],
    [1, 2, "before", [0, 1, 2, 3]],
    [2, 1, "after", [0, 1, 2, 3]],
  ] as const)("moves row %i relative to row %i using the %s drop marker", (from, target, placement, expected) => {
    const { bookmarks } = library(both)
    const current = session()
    bookmarks.startManual(current, "conversation")
    bookmarks.move(current, "all", keyOf(both[from]), keyOf(both[target]), placement)
    expect(panelOrder(bookmarks.items, "manual", current).map(keyOf)).toEqual(expected.map(i => keyOf(both[i])))
  })

  it("permutes only visible slots, preserves pins and remembers manual order across sessions and sort switches", () => {
    const sibling = { ...prompt, sessionID: "sibling" }
    const { bookmarks } = library([...both, sibling])
    const current = session()
    const rows = () => panelOrder(bookmarks.forSession(current), "manual", current).map(keyOf)
    bookmarks.startManual(current, "conversation")
    bookmarks.move(current, "prompt", keyOf(prompt2), keyOf(prompt))
    const result = [prompt2, reply, prompt, reply2].map(keyOf)
    expect(rows()).toEqual(result)
    bookmarks.togglePin(keyOf(reply))
    bookmarks.move(current, "all", keyOf(prompt2), keyOf(reply))
    expect(rows()).toEqual([reply, prompt2, prompt, reply2].map(keyOf))
    bookmarks.startManual(current, "newest")
    bookmarks.togglePin(keyOf(reply))
    expect(rows()).toEqual(result)
    expect(bookmarks.forSession(session("sibling"))).toEqual([sibling])
    const restored = library([...decodeLibrary(JSON.parse(JSON.stringify({ items: bookmarks.items }))).items])
    expect(panelOrder(restored.bookmarks.forSession(session()), "manual", session()).map(keyOf)).toEqual(result)
  })

  it("reserves Undo positions and appends new entries until even the last removal is undone", () => {
    const { bookmarks, events } = library(both)
    const current = session()
    bookmarks.startManual(current, "conversation")
    bookmarks.togglePin(keyOf(reply2))
    bookmarks.removeAll(current)
    const added = { ...reply, messageID: "msg_new", partID: "msg_new:text:0", savedAt: 131 }
    bookmarks.add(added)
    events[0].actions![0].run()
    expect(bookmarks.find(keyOf(reply2))).toMatchObject({ pinned: true, manualPosition: 3 })
    expect(bookmarks.find(keyOf(added))?.manualPosition).toBe(4)
    expect(panelOrder(bookmarks.items, "manual", current).map(keyOf)).toEqual([reply2, prompt, reply, prompt2, added].map(keyOf))
  })

  it("can move a colliding v1 import in either direction after a merge, restore and restart", () => {
    const saved = { ...reply, server: "local", manualPosition: 0, title: "Keep", color: "red" as const }
    const incoming = readBackup(JSON.stringify({ format: "opencode-response-bookmarks", version: 1,
      items: [{ ...prompt, manualPosition: 0, title: "Restored" }] }))
    const current = session(saved.sessionID, saved.server)
    const { bookmarks, events } = library([saved])
    const first = keyOf(saved)
    const second = keyOf(incoming[0])
    expect(bookmarks.restore(incoming)).toBe(1)
    bookmarks.move(current, "all", second, first, "before")
    expect(panelOrder(bookmarks.items, "manual", current)).toEqual([
      incoming[0], { ...saved, manualPosition: 1 },
    ])
    bookmarks.move(current, "all", second, first, "after")
    expect(bookmarks.find(first)).toEqual(saved)
    bookmarks.remove(second)
    expect(bookmarks.restore(incoming)).toBe(1)
    events[0].actions[0].run()
    const restored = library([...decodeLibrary(JSON.parse(JSON.stringify({ items: bookmarks.items }))).items])
    restored.bookmarks.startManual(current, "newest")
    expect(panelOrder(restored.bookmarks.items, "manual", current)).toEqual([
      saved, { ...incoming[0], manualPosition: 1 },
    ])
    restored.bookmarks.move(current, "all", first, second, "after")
    expect(panelOrder(restored.bookmarks.items, "manual", current).map(keyOf)).toEqual([second, first])
  })

  it("repairs duplicate slots across pins, hidden rows and pending Undo only in the affected session", () => {
    const current = session()
    const sibling = { ...reply, sessionID: "different", manualPosition: 7 }
    const remote = { ...reply, server: "different", manualPosition: 7 }
    const { bookmarks, events, store } = library([
      { ...reply, manualPosition: 0, pinned: true }, { ...prompt, manualPosition: 0 },
      { ...reply2, manualPosition: 1 }, { ...prompt2, manualPosition: 1 }, sibling, remote,
    ])
    bookmarks.remove(keyOf(reply2))
    bookmarks.move(current, "prompt", keyOf(prompt2), keyOf(prompt), "before")
    events[0].actions[0].run()
    expect([reply, prompt2, reply2, prompt].map(b => bookmarks.find(keyOf(b))?.manualPosition)).toEqual([0, 1, 2, 3])
    expect(bookmarks.find(keyOf(reply))?.pinned).toBe(true)
    expect(bookmarks.items).toContainEqual(sibling)
    expect(bookmarks.items).toContainEqual(remote)
    const write = vi.spyOn(store, "set")
    bookmarks.startManual(current, "oldest")
    expect(write).not.toHaveBeenCalled()
  })
})
