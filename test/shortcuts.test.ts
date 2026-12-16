// @vitest-environment jsdom
import { Command, type Context, type MountedSession, type OS } from "@opencode/plugin/gui"
import { afterEach, describe, expect, it, vi } from "vitest"
import { keyOf, undoDuration, type Bookmark } from "../src/bookmarks"
import { registerQuickBookmarks } from "../src/shortcuts"
import { library, promptBookmark, sample, session } from "./fixtures"

function setup(os: OS = "macos") {
  const { bookmarks, events } = library()
  const active = session()
  let current: MountedSession | undefined = active
  const data = active.server.data.session
  const user = data.message.get(active.id, promptBookmark.messageID)!
  const assistant = data.message.get(active.id, sample.messageID)!
  const messages: unknown[] = [user, assistant]
  const pending: { id: string }[] = []
  Object.assign(data.message, { list: () => messages })
  Object.assign(data, { pending: { list: () => pending } })
  const commands = new Map<string, Command>()
  const show = vi.fn()
  const modal = vi.fn(() => false)
  const hovered = vi.fn<(session: MountedSession) => Bookmark | undefined>()
  registerQuickBookmarks({
    desktop: { os }, sessions: { current: () => current }, toast: { show }, dialogs: { active: modal },
    add(registry: unknown, command: Command) {
      expect(registry).toBe(Command)
      commands.set(command.id, command)
    },
  } as unknown as Context, bookmarks, hovered)
  return {
    bookmarks, events, active, data, messages, pending, show, modal, hovered,
    route: (next?: MountedSession) => { current = next },
    prompt: commands.get("latest-prompt")!, response: commands.get("latest-response")!, hover: commands.get("hovered")!,
  }
}

afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe("Quick bookmarks", () => {
  it.each([
    ["macos", "ctrl+meta+j", "ctrl+meta+h"],
    ["windows", "ctrl+shift+j", "ctrl+shift+h"],
    ["linux", "ctrl+shift+j", "ctrl+shift+h"],
  ] as const)("registers editable %s commands and leaves hover unassigned", (os, j, h) => {
    const { response, prompt, hover } = setup(os)
    expect(response).toMatchObject({ title: "Bookmark latest response", bind: j, section: "session", editable: true })
    expect(prompt).toMatchObject({ title: "Bookmark latest prompt", bind: h, section: "session", editable: true })
    expect(hover).toMatchObject({ title: "Bookmark hovered message", section: "session", editable: true })
    expect(hover.bind).toBeUndefined()
  })

  it("finds the last visible text block and sent prompt without mounted rows or changing the draft", () => {
    const { bookmarks, events, response, prompt, messages, pending, data } = setup()
    const draft = document.createElement("textarea")
    draft.value = "unsent draft"
    document.body.append(draft)
    draft.focus()
    draft.setSelectionRange(2, 5)
    const user = { id: "msg_002", type: "user", time: { created: 3 }, text: "", files: [{ name: "theme.png" }] }
    const answer = { id: "msg_003", type: "assistant", time: { created: 4 }, content: [
      { type: "reasoning", text: "ignored" }, { type: "text", text: "First" }, { type: "tool" },
      { type: "text", text: "Last part" }, { type: "text", text: "  " },
    ] }
    messages.push(user, answer,
      { ...answer, id: "msg_004", content: [{ type: "tool" }] },
      { ...user, id: "msg_005", text: "queued" },
      { type: "compaction", id: "msg_006" },
      { ...user, id: "msg_007", text: "reverted" }, { ...answer, id: "msg_008" })
    pending.push({ id: "msg_005" })
    Object.assign(data, { get: () => ({ title: "Theme", revert: { messageID: "msg_007" } }) })
    response.run()
    prompt.run()
    expect(bookmarks.items).toMatchObject([
      { kind: "prompt", partID: user.id, preview: "theme.png", messageCreatedAt: 3 },
      { kind: "response", partID: "msg_003:text:1", preview: "Last part", messageCreatedAt: 4 },
    ])
    expect(document.activeElement).toBe(draft)
    expect([draft.value, draft.selectionStart, draft.selectionEnd]).toEqual(["unsent draft", 2, 5])
    expect(events.map(e => e.title)).toEqual(["Response bookmarked", "Prompt bookmarked"])
    events[0].actions![0].run()
    expect(bookmarks.items.map(item => item.partID)).toEqual([user.id])
    events[1].actions![0].run()
    expect(bookmarks.items).toHaveLength(0)
    expect(events).toHaveLength(2)
  })

  it("toggles the same entry, preserves its edits on removal Undo and invalidates earlier save actions", () => {
    vi.useFakeTimers()
    const { prompt, bookmarks, events } = setup()
    prompt.run()
    bookmarks.rename(keyOf(promptBookmark), "Custom")
    prompt.run()
    expect(bookmarks.items).toHaveLength(0)
    expect(events[1].title).toBe("Bookmark removed")
    events[1].actions![0].run()
    events[0].actions![0].run()
    expect(bookmarks.items[0].title).toBe("Custom")
    prompt.run()
    prompt.run()
    vi.advanceTimersByTime(undoDuration)
    events.at(-1)!.actions![0].run()
    expect(bookmarks.items).toHaveLength(1)
  })

  it("uses only the current hover target and handles an empty session without falling back", () => {
    const { active, hover, hovered, prompt, response, bookmarks, messages, show, events } = setup()
    hover.run()
    expect(hovered).toHaveBeenCalledWith(active)
    expect(bookmarks.items).toHaveLength(0)
    hovered.mockReturnValue(sample)
    hover.run()
    expect(bookmarks.items).toEqual([sample])
    messages.length = 0
    response.run()
    prompt.run()
    expect(show).toHaveBeenCalledTimes(3)
    expect(bookmarks.items).toEqual([sample])
    bookmarks.forget(sample.server, sample.sessionID)
    bookmarks.add(sample)
    events[0].actions![0].run()
    expect(bookmarks.items).toEqual([sample])
  })

  it("declines the key in another panel, a dialog or outside a session", () => {
    const { prompt, response, hover, hovered, modal, route, bookmarks, show } = setup()
    for (const attrs of ['id="browser-panel"', "data-browser-popup", 'class="xterm"', 'data-component="terminal"',
      'class="ocbm-editor"', 'role="menu"']) {
      document.body.innerHTML = `<div ${attrs}><input></div>`
      document.querySelector("input")!.focus()
      for (const command of [prompt, response, hover]) expect(command.run()).toBe(false)
    }
    document.body.replaceChildren()
    modal.mockReturnValue(true)
    expect(response.run()).toBe(false)
    modal.mockReturnValue(false)
    route()
    expect(prompt.enabled).toBe(false)
    expect(prompt.run()).toBe(false)
    expect(hovered).not.toHaveBeenCalled()
    expect(show).not.toHaveBeenCalled()
    expect(bookmarks.items).toHaveLength(0)
  })
})
