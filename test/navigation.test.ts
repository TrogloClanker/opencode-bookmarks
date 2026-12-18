import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { keyOf } from "../src/bookmarks"
import { host, turn } from "./host"
import { promptBookmark, sample } from "./fixtures"

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe("Native timeline", () => {
  it("continues after prepending old pages replaces a partial assistant turn ID", () => {
    const h = host()
    h.nav.jump(sample)
    h.routed.messages += 400
    h.turns.mockReturnValue([turn("new-first", 10)])
    vi.advanceTimersByTime(1350)
    expect(h.scroll).toHaveBeenCalledTimes(2)
    h.turns.mockReturnValue([turn(sample.messageID)])
    vi.advanceTimersByTime(10000)
    expect(h.scroll).toHaveBeenCalledTimes(2)
    expect(h.toast.Dismiss).toHaveBeenCalled()
  })
  it("continues through multiple batches inside a single summarized turn", () => {
    const h = host()
    h.nav.jump(sample)
    for (let i=0; i<5; i++) {
      h.routed.messages += 400
      vi.advanceTimersByTime(1350)
    }
    expect(h.scroll).toHaveBeenCalledTimes(6)
    h.services.Timeline.ActiveMessage.mockReturnValue(sample.messageID)
    vi.advanceTimersByTime(2000)
    expect(h.toast.Dismiss).toHaveBeenCalled()
  })
  it("stops stalled jumps, keeps the bookmark and offers the original", () => {
    const h = host()
    h.nav.jump(sample)
    vi.advanceTimersByTime(11000)
    expect(h.scroll).toHaveBeenCalledTimes(1)
    expect(h.bookmarks.items).toEqual([sample])
    expect(h.services.Toast.Show.mock.calls.at(-1)?.[0].actions?.[0].label).toBe("View full message")
  })
  it("keeps the overall deadline even if each retry loads another page", () => {
    const h = host()
    h.scroll.mockImplementation(() => { h.routed.messages++; return true })
    h.nav.jump(sample)
    vi.advanceTimersByTime(74_000)
    expect(h.scroll.mock.calls.length).toBeGreaterThan(1)
    expect(h.toast.Dismiss).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2_000)
    expect(h.toast.Dismiss).toHaveBeenCalledOnce()
    expect(h.services.Toast.Show.mock.calls.at(-1)?.[0].actions?.[0].label).toBe("View full message")
    expect(vi.getTimerCount()).toBe(0)
    expect(h.bookmarks.items).toEqual([sample])
  })
  it("jumps to the saved step even when a turn has an earlier anchor", () => {
    const item = {...sample,anchorID:"first"}
    const h = host([item])
    h.turns.mockReturnValue([turn("first")])
    h.nav.jump(item)
    vi.advanceTimersByTime(1000)
    expect(h.scroll).toHaveBeenCalledWith(item.sessionID,item.messageID,{highlight:true})
    expect(h.services.Toast.Show).not.toHaveBeenCalled()
  })
  it.each(["route","remove","stop"] as const)("cancels retries on %s", action => {
    const h = host()
    h.nav.jump(sample)
    h.routed.messages += 400
    vi.advanceTimersByTime(500)
    if (action === "route") h.route.Fire()
    if (action === "remove") h.bookmarks.remove(keyOf(sample))
    if (action === "stop") h.services.Toast.Show.mock.calls[0][0].actions![0].run!()
    vi.advanceTimersByTime(5000)
    expect(h.scroll).toHaveBeenCalledTimes(1)
  })
  it("navigates through every kind in session order independent of pins and manual positions", () => {
    const h=host([{...sample,pinned:true,manualPosition:0},promptBookmark,{...sample,server:"remote"}])
    h.nav.step(1)
    h.nav.step(1)
    h.nav.step(1)
    h.nav.step(-1)
    expect(h.scroll.mock.calls.map(x=>x[1])).toEqual([promptBookmark.messageID,sample.messageID,promptBookmark.messageID])
    h.route.Fire()
    h.nav.step(-1)
    expect(h.scroll.mock.calls.at(-1)?.[1]).toBe(sample.messageID)
  })
  it("copies and reads the requested text part, never the truncated preview", async () => {
    const h=host()
    h.read.mockResolvedValue({ok:true,json:{data:{id:sample.messageID,type:"assistant",
      content:[{type:"text",text:"  source\ntext "},{type:"text",text:"later"}]}}})
    await h.nav.copy(sample)
    expect(h.services.System.CopyText).toHaveBeenCalledWith("  source\ntext ")
    await h.nav.view(sample)
    expect(h.nav.reader()?.text).toBe("  source\ntext ")
    h.route.Fire()
    expect(h.nav.reader()).toBeUndefined()
  })
  it("discards a read that resolves after switching away", async () => {
    const h=host([promptBookmark])
    h.read.mockResolvedValue({ok:true,json:{data:{id:promptBookmark.messageID,type:"user",text:"private"}}})
    const done = h.nav.copy(promptBookmark)
    h.route.Fire()
    await done
    expect(h.services.System.CopyText).not.toHaveBeenCalled()
  })
  it("keeps unavailable bookmarks without copying a preview", async () => {
    const h=host()
    await h.nav.copy(sample)
    expect(h.services.System.CopyText).not.toHaveBeenCalled()
    expect(h.bookmarks.items).toEqual([sample])
  })
})
