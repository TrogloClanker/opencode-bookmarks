// @vitest-environment jsdom
import { Command, type Context, type MountedSession, type OS } from "@opencode/plugin/gui"
import { createRoot, createSignal } from "solid-js"
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { keyOf, type Bookmark } from "../src/bookmarks"
import { registerNavigation } from "../src/navigation"
import { reveal } from "../src/timeline"
import { library, promptBookmark, sample, session } from "./fixtures"

vi.mock("../src/timeline", () => ({ reveal: vi.fn() }))
const show = vi.mocked(reveal)
const first = { ...promptBookmark, manualPosition: 2 }
const answer = { ...sample, manualPosition: 1 }
const last = { ...first, partID: "msg_003", messageID: "msg_003", messageCreatedAt: 3, pinned: true }

function setup(items: Bookmark[] = [last, answer, first], os: OS = "macos") {
  const { bookmarks } = library(items)
  const commands = new Map<string, Command>()
  const get = vi.fn().mockImplementation(async ({ messageID }) => ({
    id: messageID, type: sample.messageID === messageID ? "assistant" : "user",
  }))
  const base = session()
  const source = { ...base, server: {
    ...base.server, connected: true, client: { session: { message: { get } } },
  } } as unknown as MountedSession
  const [current, route] = createSignal<MountedSession | undefined>(source)
  const copyText = vi.fn().mockResolvedValue(undefined)
  const toast = vi.fn(() => ({ dismiss: vi.fn() }))
  const active = vi.fn(() => false)
  const ctx = {
    desktop: { os }, sessions: { current }, signal: new AbortController().signal,
    system: { copy: copyText }, toast: { show: toast }, dialogs: { active },
    add(registry: unknown, command: Command) {
      expect(registry).toBe(Command)
      commands.set(command.id, command)
    },
  } as unknown as Context
  const api = createRoot(dispose => {
    onTestFinished(dispose)
    return registerNavigation(ctx, bookmarks)
  })
  return { ...api, get, route, source, copyText, toast, bookmarks, active,
    previous: commands.get("previous")!, next: commands.get("next")! }
}

afterEach(() => {
  show.mockReset()
  document.body.replaceChildren()
})

describe("Keyboard-only bookmark navigation", () => {
  it.each([
    ["macos", "ctrl+meta+arrowup", "ctrl+meta+arrowdown"],
    ["windows", "ctrl+shift+pageup", "ctrl+shift+pagedown"],
    ["linux", "ctrl+shift+pageup", "ctrl+shift+pagedown"],
  ] as const)("registers hidden commands for %s", (os, up, down) => {
    const { previous, next } = setup(undefined, os)
    expect(previous).toMatchObject({ title: "Previous bookmark", bind: up, hidden: true, section: "session" })
    expect(next).toMatchObject({ title: "Next bookmark", bind: down, hidden: true, section: "session" })
  })

  it("uses the whole session in conversation order from a panel click, independent of pins and positions", async () => {
    const other = { ...first, sessionID: "other", messageCreatedAt: 2 }
    const remote = { ...last, server: "other", messageCreatedAt: 2 }
    const { next, previous, jump } = setup([last, answer, other, remote, first])
    await jump(first)
    await next.run()
    await next.run()
    await next.run()
    await previous.run()
    await previous.run()
    await previous.run()
    expect(show.mock.calls.map(([, item]) => item)).toEqual([first, answer, last, answer, first])
  })

  it("starts at the appropriate end and resets on deletion or a new session visit", async () => {
    const { previous, next, bookmarks, route, source } = setup()
    await previous.run()
    bookmarks.remove(keyOf(last))
    await next.run()
    route({ ...source, visit: {} })
    await next.run()
    expect(show.mock.calls.map(([, item]) => item)).toEqual([last, first, first])
    route(undefined)
    expect(next.enabled).toBe(false)
    expect(next.run()).toBe(false)
  })

  it("yields for an empty session, modal, rename, browser or terminal and stops at both ends", async () => {
    const { active, next, previous, bookmarks } = setup([])
    expect(next.enabled).toBe(false)
    expect(previous.run()).toBe(false)
    bookmarks.add(first)
    active.mockReturnValue(true)
    expect(next.run()).toBe(false)
    active.mockReturnValue(false)
    for (const attrs of ['class="ocbm-editor"', 'class="xterm"', 'data-component="terminal"', 'id="browser-panel"', 'data-browser-popup']) {
      document.body.innerHTML = `<div ${attrs}><input></div>`
      document.querySelector("input")!.focus()
      expect(next.run()).toBe(false)
    }
    document.body.replaceChildren()
    await next.run()
    await next.run()
    await previous.run()
    expect(show).toHaveBeenCalledTimes(1)
  })

  it("does not advance on failure or cancellation, and ignores repeated keys during one load", async () => {
    const { next, get } = setup()
    show.mockRejectedValueOnce(new Error("not available")).mockRejectedValueOnce(new DOMException("cancel", "AbortError"))
    await next.run()
    await next.run()
    await Promise.all([next.run(), next.run()])
    expect(get).toHaveBeenCalledTimes(3)
    expect(show.mock.calls.map(([, item]) => item)).toEqual([first, first, first])
  })

  it("aborts pending lookups on a session change", async () => {
    const { next, get, route } = setup()
    const task = next.run()
    route(session("other"))
    await task
    expect(get.mock.calls[0][1].signal.aborted).toBe(true)
    expect(show).not.toHaveBeenCalled()
  })
})

describe("Copy bookmarked content", () => {
  it("uses cached prompt text or only the chosen text block, without navigation", async () => {
    const block = { ...answer, title: "My title", partID: "msg_001:text:1" }
    const { copy, copyText, get } = setup([first, block])
    await copy(first)
    await copy(block)
    expect(copyText.mock.calls).toEqual([[first.preview], ["Second part"]])
    expect(get).not.toHaveBeenCalled()
    expect(show).not.toHaveBeenCalled()
  })

  it("copies exact Markdown from one remote message without rewriting the bookmarks", async () => {
    const part = { ...answer, messageID: "msg_remote", partID: "msg_remote:text:1" }
    const sibling = { ...part, partID: "msg_remote:text:0" }
    const { copy, copyText, get, bookmarks } = setup([part, sibling])
    const before = bookmarks.items
    const text = "  ## Title\n\n```ts\n  const a = 1\n```\n" + "long ".repeat(100)
    get.mockResolvedValue({ id: part.messageID, type: "assistant", time: { created: 300 },
      content: [{ type: "text", text: "Other" }, { type: "reasoning", text: "ignore" }, { type: "tool" }, { type: "text", text }] })
    await copy(part)
    expect(copyText).toHaveBeenCalledWith(text)
    expect(get).toHaveBeenCalledTimes(1)
    expect(bookmarks.items).toBe(before)
    expect(JSON.stringify(bookmarks.items)).not.toContain("long long")
  })

  it("leaves the clipboard alone for unavailable text, an attachment, a missing part and a stale session", async () => {
    const { copy, get, route, copyText, bookmarks, toast } = setup()
    get.mockRejectedValueOnce(new Error("offline"))
    await copy(last)
    expect(bookmarks.items).toHaveLength(3)
    const missing = { ...answer, partID: "msg_001:text:10" }
    bookmarks.add(missing)
    get.mockResolvedValueOnce({ type: "assistant", id: answer.messageID, content: [{ type: "text", text: "Wrong part" }] })
    await copy(missing)
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("unavailable") }))
    expect(bookmarks.find(keyOf(missing))).toBeDefined()
    get.mockResolvedValueOnce({ type: "user", id: last.messageID, text: "", files: [{ name: "test.txt" }] })
    await copy(last)
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("no text") }))
    get.mockResolvedValueOnce({ type: "user", id: last.messageID, text: "stale" })
    const task = copy(last)
    route(session("other"))
    await task
    expect(copyText).not.toHaveBeenCalled()
    expect(show).not.toHaveBeenCalled()
  })

  it("reports clipboard rejection and never falls back to the preview", async () => {
    const { copy, copyText, toast } = setup()
    copyText.mockRejectedValueOnce(new Error("Denied"))
    await copy(first)
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "error", description: expect.stringContaining("clipboard") }))
    expect(copyText).toHaveBeenCalledTimes(1)
  })
})
