import { afterEach, describe, expect, it, vi } from "vitest"
import { keyOf, undoDuration } from "../src/bookmarks"
import { preview, bookmarkColors } from "../src/model"
import { decodeLibrary } from "../src/import"
import { library, promptBookmark, sample, session } from "./fixtures"

const key = keyOf(sample)
const named = { ...sample, title: "Fix the flicker" }
const second = { ...sample, partID: "msg_002:text:0", messageID: "msg_002", savedAt: 125 }

afterEach(() => vi.useRealTimers())

describe("Session bookmarks", () => {
  it("reuses per-session indexes and invalidates exact and anchored lookups on a store replacement", () => {
    const anchored = { ...second, anchorID: sample.messageID }
    const { bookmarks, store } = library([anchored, sample, { ...sample, server: "other" }])
    const active = session()
    const items = bookmarks.forSession(active)
    expect(bookmarks.forSession(active)).toBe(items)
    expect(bookmarks.forMessage(active, sample.messageID)).toBe(sample)
    store.set({ items: [anchored] })
    expect(bookmarks.forSession(active)).not.toBe(items)
    expect(bookmarks.forMessage(active, sample.messageID)).toBe(anchored)
    expect(bookmarks.find(key)).toBeUndefined()
    expect(bookmarks.forMessage(session(sample.sessionID, "other"), sample.messageID)).toBeUndefined()
  })
  it("uses response identity, keeps duplicate previews and orders new entries first", () => {
    const { bookmarks } = library()
    bookmarks.add(sample)
    bookmarks.rename(key, named.title)
    bookmarks.add(sample)
    bookmarks.add(second)
    expect(bookmarks.items).toEqual([second, named])
    bookmarks.rename(key, "  ")
    expect(bookmarks.find(key)).toEqual(sample)
  })

  it("round-trips responses and prompts without needing an open tab", () => {
    const { bookmarks, store } = library()
    bookmarks.add(named)
    bookmarks.add(promptBookmark)
    const decoded = decodeLibrary(JSON.parse(JSON.stringify(store.value)))
    expect(decoded.items).toEqual([promptBookmark, named])
  })

  it.each(["kind", "messageCreatedAt"] as const)("requires %s on every stored bookmark", field => {
    const { [field]: _omitted, ...incomplete } = sample
    expect(() => decodeLibrary({ items: [incomplete] })).toThrow()
  })

  it("persists exactly eight bookmark colors and preserves them through rename and Undo", () => {
    const { bookmarks, events, store } = library([promptBookmark, sample])
    expect(new Set(bookmarkColors).size).toBe(8)
    for (const color of bookmarkColors) {
      bookmarks.setColors([sample], color)
      const saved = decodeLibrary(JSON.parse(JSON.stringify(store.value)))
      expect(saved.items).toEqual([promptBookmark, { ...sample, color }])
    }
    bookmarks.rename(key, named.title)
    bookmarks.remove(key)
    events[0].actions![0].run()
    expect(bookmarks.find(key)).toEqual({ ...named, color: bookmarkColors.at(-1) })
    bookmarks.setColors([sample], undefined)
    expect(bookmarks.find(key)).toEqual(named)
    expect(bookmarks.find(key)).not.toHaveProperty("color")
  })

  it("tracks session title changes independently of a custom bookmark name", () => {
    vi.useFakeTimers()
    const { bookmarks, events } = library([named, second])
    bookmarks.remove(key)
    bookmarks.sessionRenamed(sample.server, sample.sessionID, "Theme fixes")
    events[0].actions![0].run()
    expect(bookmarks.items.map(item => item.sessionTitle)).toEqual(["Theme fixes", "Theme fixes"])
    expect(bookmarks.find(key)?.title).toBe(named.title)
  })

  it("skips writes when a bookmark or session name is unchanged", () => {
    const { bookmarks, store } = library([sample])
    const write = vi.spyOn(store, "set")
    bookmarks.rename(key, "   ")
    bookmarks.sessionRenamed(sample.server, sample.sessionID, sample.sessionTitle)
    expect(write).not.toHaveBeenCalled()
  })

  it("isolates sessions within a project and identical session IDs on other servers", () => {
    const sibling = { ...second, sessionID: "ses_other" }
    const remote = { ...named, server: "elsewhere" }
    const { bookmarks } = library([sample, sibling, remote, promptBookmark])
    expect(bookmarks.forSession(session())).toEqual([sample, promptBookmark])
    expect(bookmarks.forSession(session("ses_other"))).toEqual([sibling])
    expect(bookmarks.forSession(session(sample.sessionID, remote.server))).toEqual([remote])
  })

  it("keeps a conversation's bookmarks after a move or a fresh tab", () => {
    const { bookmarks } = library([named])
    expect(bookmarks.forSession(session(sample.sessionID, sample.server, "two"))).toEqual([named])
    expect(bookmarks.forSession(session())).toEqual([named])
  })

  it("keeps a prompt and response in the same turn independently removable", () => {
    const { bookmarks, events } = library([named])
    bookmarks.add(promptBookmark)
    bookmarks.remove(keyOf(promptBookmark))
    expect(bookmarks.items).toEqual([named])
    events[0].actions![0].run()
    bookmarks.forget(sample.server, sample.sessionID, sample.messageID)
    expect(bookmarks.items).toEqual([promptBookmark])
  })

  it("normalizes whitespace and bounds previews without splitting a Unicode character", () => {
    expect(preview(" first\n  paragraph\t here  ")).toBe("first paragraph here")
    expect(preview("💡".repeat(155))).toBe("💡".repeat(149) + "…")
  })
})

describe("Immediate removal", () => {
  it("clears one session in a single write and restores the whole batch with one Undo", () => {
    vi.useFakeTimers()
    const colored = { ...named, color: "cyan" as const }
    const remote = { ...named, server: "other" }
    const sibling = { ...promptBookmark, sessionID: "ses_other" }
    const initial = [second, promptBookmark, sibling, colored, remote]
    const { bookmarks, events, store } = library(initial)
    const write = vi.spyOn(store, "set")
    bookmarks.removeAll(session())
    expect(bookmarks.items).toEqual([sibling, remote])
    expect(write).toHaveBeenCalledOnce()
    bookmarks.removeAll(session())
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ title: "3 bookmarks removed", duration: undoDuration })
    const undo = events[0].actions![0].run
    undo()
    undo()
    expect(write).toHaveBeenCalledTimes(2)
    expect(bookmarks.forSession(session())).toEqual([second, promptBookmark, colored])
    expect(bookmarks.items).toHaveLength(5)
  })

  it("preserves a replacement with the same key saved after the confirmation opened", () => {
    vi.useFakeTimers()
    const { bookmarks, events } = library([named])
    const selected = bookmarks.forSession(session())
    bookmarks.remove(key)
    const replacement = { ...sample, savedAt: 456 }
    bookmarks.add(replacement)
    bookmarks.removeAll(session(), selected)
    expect(bookmarks.items).toEqual([replacement])
    expect(events).toHaveLength(1)
  })

  it("skips deleted and re-bookmarked messages when undoing a session removal", () => {
    vi.useFakeTimers()
    const { bookmarks, events } = library([second, promptBookmark, named])
    bookmarks.removeAll(session())
    expect(bookmarks.candidates()).toHaveLength(3)
    bookmarks.forget(sample.server, sample.sessionID, second.messageID)
    bookmarks.sessionRenamed(sample.server, sample.sessionID, "New title")
    const fresh = { ...sample, savedAt: 200, title: "Saved again" }
    bookmarks.add(fresh)
    events[0].actions![0].run()
    expect(bookmarks.items).toEqual([fresh, { ...promptBookmark, sessionTitle: "New title" }])
    bookmarks.removeAll(session())
    vi.advanceTimersByTime(undoDuration)
    events[1].actions![0].run()
    expect(bookmarks.candidates()).toEqual([])
  })

  it("keeps earlier single removals separate from a later session removal", () => {
    vi.useFakeTimers()
    const { bookmarks, events } = library([second, promptBookmark, named])
    bookmarks.remove(key)
    bookmarks.removeAll(session())
    events[1].actions![0].run()
    expect(bookmarks.items).toEqual([second, promptBookmark])
    events[0].actions![0].run()
    expect(bookmarks.items).toEqual([second, promptBookmark, named])
    bookmarks.removeAll(session())
    bookmarks.forget(sample.server, sample.sessionID)
    events[2].actions![0].run()
    expect(bookmarks.items).toEqual([])
  })

  it("restores the original title, position and destination exactly once", () => {
    vi.useFakeTimers()
    const { bookmarks, events } = library([second, named])
    bookmarks.remove(key)
    expect(bookmarks.items).toEqual([second])
    expect(events[0].duration).toBe(5000)
    const undo = events[0].actions![0].run
    vi.advanceTimersByTime(4999)
    undo()
    undo()
    expect(bookmarks.items).toEqual([second, named])
  })

  it("releases timers and disables both kinds of Undo when the plugin unloads", () => {
    vi.useFakeTimers()
    const { bookmarks, events } = library([promptBookmark])
    bookmarks.add(sample, true)
    bookmarks.remove(keyOf(promptBookmark))
    expect(vi.getTimerCount()).toBe(2)
    bookmarks.dispose()
    expect(vi.getTimerCount()).toBe(0)
    for (const event of events) event.actions![0].run()
    expect(bookmarks.candidates()).toEqual([sample])
  })

  it("expires after five seconds even if the notification is still visible", () => {
    vi.useFakeTimers()
    const { bookmarks, events } = library([named])
    bookmarks.remove(key)
    vi.advanceTimersByTime(undoDuration)
    events[0].actions![0].run()
    expect(bookmarks.candidates()).toEqual([])
  })

  it("invalidates old Undo actions after saving the same response again", () => {
    vi.useFakeTimers()
    const { bookmarks, events } = library([named])
    bookmarks.remove(key)
    bookmarks.add(sample)
    bookmarks.remove(key)
    events[0].actions![0].run()
    expect(bookmarks.items).toEqual([])
    events[1].actions![0].run()
    expect(bookmarks.items).toEqual([sample])
  })

  it("does not restore a deleted source, including while Undo is pending", () => {
    vi.useFakeTimers()
    const { bookmarks, events } = library([named, second])
    bookmarks.remove(key)
    bookmarks.forget(named.server, named.sessionID, named.messageID)
    events[0].actions![0].run()
    expect(bookmarks.items).toEqual([second])
  })
})
