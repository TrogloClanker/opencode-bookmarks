// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import type { Command, Context } from "@opencode/plugin/gui"
import { createRoot } from "solid-js"
import { keyOf } from "../src/bookmarks"
import { registerNavigation } from "../src/navigation"
import { afterEach, describe, expect, it, vi } from "vitest"
import { bindTimeline, identify, readBookmark, reveal } from "../src/timeline"
import { library, promptBookmark, sample, session } from "./fixtures"

function row(part = sample.partID, prompt = promptBookmark.messageID) {
  const element = document.createElement("section")
  element.dataset.messageId = prompt
  element.innerHTML = '<div data-component="text-part"><div data-slot="text-part-copy-wrapper">' +
    '<div><button aria-label="Copy response"></button></div><span>Build</span></div></div>'
  const text = element.querySelector<HTMLElement>("[data-component]")!
  text.dataset.timelinePartId = part
  const footer = element.querySelector<HTMLElement>("[data-slot]")!
  return { element, text, footer }
}

function promptRow(id = promptBookmark.messageID) {
  const element = document.createElement("section")
  element.dataset.messageId = id
  element.dataset.timelineRow = "UserMessage"
  element.innerHTML = '<div data-component="user-message"><div data-slot="user-message-body">' +
    '<div data-slot="user-message-text"><span data-slot="user-message-menu"><button>More</button></span></div></div>' +
    '<div data-slot="user-message-copy-wrapper"><span data-slot="user-message-meta-wrap"></span></div></div>'
  const text = element.querySelector<HTMLElement>("[data-component]")!
  text.dataset.timelinePartId = id + ":text:0"
  const footer = element.querySelector<HTMLElement>('[data-slot="user-message-copy-wrapper"]')!
  return { element, text, footer }
}

// Desktop renders the menu in a portal outside the conversation.
function promptMenu(prompt: ReturnType<typeof promptRow>) {
  vi.stubGlobal("PointerEvent", MouseEvent)
  const trigger = prompt.text.querySelector<HTMLButtonElement>('[data-slot="user-message-menu"] button')!
  const menu = document.createElement("div")
  trigger.id = "actions-" + prompt.element.dataset.messageId
  menu.id = trigger.id + "-menu"
  menu.setAttribute("role", "menu")
  menu.setAttribute("aria-labelledby", trigger.id)
  menu.dataset.component = "menu-v2-content"
  menu.innerHTML = '<div role="group"><time>12:48</time></div><div role="separator"></div>' +
    '<div role="menuitem" tabindex="-1">Copy message</div><div role="menuitem" tabindex="-1">Fork from here</div>' +
    '<div role="separator"></div><div role="menuitem" tabindex="-1">Undo</div>'
  function close() {
    trigger.setAttribute("aria-expanded", "false")
    trigger.removeAttribute("aria-controls")
    menu.remove()
  }
  trigger.addEventListener("pointerdown", close)
  function open() {
    trigger.setAttribute("aria-expanded", "true")
    trigger.setAttribute("aria-controls", menu.id)
    document.body.append(menu)
  }
  return { trigger, open, close, menu, action: () => menu.querySelector<HTMLElement>(".ocbm-prompt-action") }
}

function desktopStyles() {
  // jsdom recognizes screen queries but cannot detect a mouse.
  const styles = readFileSync(`${import.meta.dirname}/../src/style.css`, "utf8")
  const style = document.createElement("style")
  style.textContent = `
    [data-slot="user-message-copy-wrapper"] { column-gap: 8px; }
    [data-slot="text-part-copy-wrapper"] { column-gap: 4px; }
    [data-slot="user-message-copy-wrapper"], [data-slot="text-part-copy-wrapper"]:not([data-keep-copy-visible]) {
      opacity: 0; pointer-events: none;
    }
    ${styles.replaceAll("(hover: hover)", "screen")}
  `
  document.body.append(style)
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("Desktop bookmark controls", () => {
  it("adds Bookmark to the owning prompt menu and synchronizes removal and Undo with the icon", async () => {
    const root = document.createElement("main")
    const prompt = promptRow()
    root.append(promptRow("msg_earlier").element, prompt.element)
    document.body.append(root)
    const { bookmarks, events } = library()
    const binding = bindTimeline(root, session(), bookmarks)
    const { open, menu, action } = promptMenu(prompt)
    const icon = prompt.footer.querySelector<HTMLButtonElement>("[data-prompt-bookmark]")!
    try {
      open()
      await vi.waitFor(() => expect(action()?.textContent).toBe("Bookmark"))
      const entries = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      expect(entries.map(el => el.textContent)).toEqual(["Copy message", "Bookmark", "Fork from here", "Undo"])
      action()!.click()
      expect(menu.isConnected).toBe(false)
      binding.update()
      expect(bookmarks.items).toMatchObject([{ kind: "prompt", messageID: promptBookmark.messageID }])
      expect(icon.ariaPressed).toBe("true")
      open()
      await vi.waitFor(() => expect(action()?.textContent).toBe("Remove bookmark"))
      action()!.click()
      binding.update()
      expect(icon.ariaPressed).toBe("false")
      open()
      await vi.waitFor(() => expect(action()?.textContent).toBe("Bookmark"))
      events[0].actions![0].run()
      binding.update()
      expect(action()?.textContent).toBe("Remove bookmark")
      expect(icon.ariaPressed).toBe("true")
      expect(menu.querySelectorAll(".ocbm-prompt-action")).toHaveLength(1)
    } finally { binding.dispose() }
    expect(action()).toBeNull()
    expect(menu.querySelectorAll('[role="menuitem"]')).toHaveLength(3)
  })

  it("ignores unrelated menus and never applies an open action to a recycled prompt", () => {
    const prompt = promptRow()
    document.body.append(prompt.element)
    const { open, menu, action, trigger } = promptMenu(prompt)
    open()
    menu.setAttribute("aria-labelledby", "unrelated")
    const { bookmarks } = library()
    const binding = bindTimeline(prompt.element, session(), bookmarks)
    try {
      expect(action()).toBeNull()
      menu.setAttribute("aria-labelledby", trigger.id)
      binding.update()
      expect(action()?.textContent).toBe("Bookmark")
      prompt.element.dataset.messageId = sample.messageID
      prompt.text.dataset.timelinePartId = sample.messageID + ":text:0"
      action()!.click()
      expect(menu.isConnected).toBe(true)
      expect(bookmarks.items).toHaveLength(0)
      binding.update()
      expect(action()).toBeNull()
    } finally { binding.dispose() }
  })

  it.each(["Enter", " "])("supports keyboard navigation and selects only Bookmark with %j", activation => {
    const prompt = promptRow()
    document.body.append(prompt.element)
    const { open, menu, action } = promptMenu(prompt)
    open()
    const { bookmarks } = library()
    const binding = bindTimeline(prompt.element, session(), bookmarks)
    try {
      const [copy, bookmark, fork] = menu.querySelectorAll<HTMLElement>('[role="menuitem"]')
      const key = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
      expect(bookmark).toBe(action())
      copy.focus()
      key("ArrowDown")
      expect(document.activeElement).toBe(bookmark)
      key("ArrowDown")
      expect(document.activeElement).toBe(fork)
      key("ArrowUp")
      expect(document.activeElement).toBe(bookmark)
      copy.dataset.disabled = ""
      key("ArrowUp")
      expect(document.activeElement).toBe(menu.lastElementChild)
      key("Home")
      expect(document.activeElement).toBe(bookmark)
      key(activation)
      expect(bookmarks.items).toHaveLength(1)
      expect(menu.isConnected).toBe(false)
    } finally { binding.dispose() }
  })

  it("keeps saved icons clickable at rest, with matching gaps and hidden neighbors", () => {
    desktopStyles()
    const prompt = promptRow()
    const reply = row()
    document.body.append(prompt.element, reply.element)
    const { bookmarks, events } = library([sample, promptBookmark])
    const binding = bindTimeline(document.body, session(), bookmarks)
    try {
      expect(getComputedStyle(prompt.footer).columnGap).toBe(getComputedStyle(reply.footer).columnGap)
      for (const { footer } of [prompt, reply]) {
        const button = footer.querySelector<HTMLButtonElement>(".ocbm-bookmark")!
        expect(getComputedStyle(footer).opacity).toBe("1")
        expect(getComputedStyle(button).opacity).not.toBe("0")
        expect(getComputedStyle(button).pointerEvents).toBe("auto")
        for (const neighbor of footer.querySelectorAll(":scope > :not(.ocbm-bookmark)")) {
          expect(getComputedStyle(neighbor).opacity).toBe("0")
        }
        button.click()
        binding.update()
        expect(getComputedStyle(footer).opacity).toBe("0")
        events.at(-1)!.actions![0].run()
        binding.update()
        expect(getComputedStyle(footer).opacity).toBe("1")
      }
      prompt.text.dataset.runHovered = ""
      const label = prompt.footer.querySelector('[data-slot="user-message-meta-wrap"]')!
      expect(getComputedStyle(label).opacity).not.toBe("0")
      reply.footer.dataset.keepCopyVisible = ""
      expect(getComputedStyle(reply.footer.firstElementChild!).opacity).not.toBe("0")
    } finally { binding.dispose() }
  })

  it("identifies the exact text part in a turn with reasoning, tools and several text parts", () => {
    const { footer } = row("msg_001:text:1")
    expect(identify(footer)).toEqual({ kind: "response", messageID: "msg_001", partID: "msg_001:text:1", ordinal: 1 })
    expect(readBookmark(session(), footer)?.preview).toBe("Second part")
    expect(readBookmark(session(), row("msg_001:text:2").footer)).toBeUndefined()
    expect(readBookmark(session(), row("msg_another:text:0").footer)).toBeUndefined()
    expect(identify(row("msg_001:reasoning:0").footer)).toBeUndefined()
    expect(identify(row("tool_1").footer)).toBeUndefined()
  })

  it("saves the same response even when its prompt is outside the loaded history", () => {
    const { footer } = row(sample.partID, sample.messageID)
    const item = readBookmark(session(), footer)
    expect(item).toEqual({ ...sample, savedAt: expect.any(Number) })
  })

  it("resolves the hovered prompt or exact text block only in the active, bound timeline", () => {
    const active = session()
    const { bookmarks } = library()
    const prompt = promptRow()
    const response = row("msg_001:text:1")
    document.body.append(prompt.element, response.element)
    const binding = bindTimeline(document.body, active, bookmarks)
    try {
      expect(binding.hovered(active)).toBeUndefined()
      prompt.text.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
      expect(binding.hovered(active)).toMatchObject({ kind: "prompt", partID: promptBookmark.partID })
      prompt.text.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }))
      response.text.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
      expect(binding.hovered(active)).toMatchObject({ kind: "response", partID: "msg_001:text:1", preview: "Second part" })
      expect(binding.hovered(session())).toBeUndefined()
      response.element.remove()
      expect(binding.hovered(active)).toBeUndefined()
    } finally { binding.dispose() }
  })

  it("waits for the message timestamp before saving a bookmark", () => {
    const active = session()
    Object.assign(active.server.data.session.message, {
      get: () => ({ id: promptBookmark.messageID, type: "user", text: promptBookmark.preview }),
    })
    expect(readBookmark(active, promptRow().text)).toBeUndefined()
  })

  it("keeps Copy intact, handles re-rendered controls once, and cleans up", async () => {
    const { bookmarks } = library()
    const { footer, element } = row()
    const copy = footer.querySelector("button")!
    const onCopy = vi.fn()
    copy.addEventListener("click", onCopy)
    document.body.append(element)
    const binding = bindTimeline(document.body, session(), bookmarks)
    const button = footer.querySelector<HTMLButtonElement>("[data-response-bookmark]")!
    expect(button.previousElementSibling).toBe(copy.parentElement)
    expect(button.ariaLabel).toBe("Bookmark response")
    button.click()
    binding.update()
    expect(button.ariaPressed).toBe("true")
    expect(bookmarks.items).toHaveLength(1)
    expect(onCopy).not.toHaveBeenCalled()
    copy.click()
    expect(onCopy).toHaveBeenCalledOnce()
    const replacement = row()
    element.replaceWith(replacement.element)
    await vi.waitFor(() => {
      expect(document.querySelectorAll("[data-response-bookmark]")).toHaveLength(1)
      expect(replacement.footer.querySelector("button[aria-pressed=true]")).toBeTruthy()
    })
    expect(footer.querySelector("[data-response-bookmark]")).toBeNull()
    binding.dispose()
    expect(document.querySelector("[data-response-bookmark]")).toBeNull()
    expect(replacement.footer.querySelector('[aria-label="Copy response"]')).toBeTruthy()
  })

  it("saves a whole prompt separately from its reply and keeps the prompt menu intact", () => {
    const { bookmarks, events } = library()
    const prompt = promptRow()
    const reply = row()
    document.body.append(prompt.element, reply.element)
    const menu = prompt.text.querySelector("button")!
    const onMenu = vi.fn()
    menu.addEventListener("click", onMenu)
    const binding = bindTimeline(document.body, session(), bookmarks)
    try {
      const save = prompt.footer.querySelector<HTMLButtonElement>("[data-prompt-bookmark]")!
      const respond = reply.footer.querySelector<HTMLButtonElement>("[data-response-bookmark]")!
      expect(save.previousElementSibling).toBe(prompt.footer.querySelector('[data-slot="user-message-meta-wrap"]'))
      expect(save.title).toBe("Bookmark prompt")
      expect(save.ariaLabel).toBe(save.title)
      save.click()
      binding.update()
      expect(save.ariaPressed).toBe("true")
      expect(respond.ariaPressed).toBe("false")
      expect(bookmarks.items[0]).toMatchObject({ ...promptBookmark, savedAt: expect.any(Number) })
      expect(onMenu).not.toHaveBeenCalled()
      menu.click()
      expect(onMenu).toHaveBeenCalledOnce()
      respond.click()
      binding.update()
      expect(respond.ariaPressed).toBe("true")
      expect(bookmarks.items).toHaveLength(2)
      save.click()
      binding.update()
      expect(save.ariaPressed).toBe("false")
      expect(bookmarks.items[0].kind).toBe("response")
      events[0].actions![0].run()
      binding.update()
      expect(save.ariaPressed).toBe("true")
    } finally { binding.dispose() }
    expect(document.querySelector(".ocbm-bookmark")).toBeNull()
  })

  it("tracks grouped, pending and recycled prompts without creating extra buttons", async () => {
    desktopStyles()
    const { bookmarks } = library([promptBookmark])
    const { element, text, footer } = promptRow()
    text.dataset.pending = "true"
    document.body.append(element)
    const binding = bindTimeline(document.body, session(), bookmarks)
    try {
      const controls = () => element.querySelectorAll<HTMLButtonElement>("[data-prompt-bookmark]")
      expect(controls()).toHaveLength(0)
      delete text.dataset.pending
      await vi.waitFor(() => expect(controls()[0]?.ariaPressed).toBe("true"))
      text.dataset.runMetaHidden = ""
      await vi.waitFor(() => expect(controls()[0]?.parentElement?.dataset.slot).toBe("user-message-body"))
      expect(getComputedStyle(controls()[0]).opacity).not.toBe("0")
      delete text.dataset.runMetaHidden
      await vi.waitFor(() => expect(footer.lastElementChild).toBe(controls()[0]))
      expect(controls()).toHaveLength(1)
      element.dataset.messageId = "msg_recycled"
      await vi.waitFor(() => expect(controls()).toHaveLength(0))
      text.dataset.timelinePartId = "msg_recycled:text:0"
      await vi.waitFor(() => expect(controls()[0]?.ariaPressed).toBe("false"))
      expect(controls()).toHaveLength(1)
    } finally { binding.dispose() }
  })

  it("supports attachment-only prompts without copying file contents into the preview", () => {
    desktopStyles()
    const { bookmarks } = library()
    const { element, text } = promptRow()
    delete text.dataset.timelinePartId
    text.innerHTML = '<div data-slot="user-message-attachments"><span>Image</span></div>'
    const active = session()
    Object.assign(active.server.data.session.message, {
      get: () => ({ id: promptBookmark.messageID, type: "user", time: { created: 1 },
        text: " ", files: [{ name: "theme.png", data: "private" }] }),
    })
    document.body.append(element)
    const binding = bindTimeline(document.body, active, bookmarks)
    try {
      const button = text.querySelector<HTMLButtonElement>("[data-prompt-bookmark]")!
      expect(getComputedStyle(button).opacity).toBe("0")
      button.click()
      binding.update()
      expect(getComputedStyle(button).opacity).not.toBe("0")
      expect(bookmarks.items[0]).toMatchObject({ kind: "prompt", preview: "theme.png", messageID: promptBookmark.messageID })
    } finally { binding.dispose() }
  })

  it("does not inject an action into a code block, goal or tool output", () => {
    const { bookmarks } = library()
    document.body.innerHTML = '<div data-message-id="msg_000"><pre><button>Copy</button></pre></div>'
    document.body.append(row("msg_001:reasoning:0").element)
    const goal = promptRow()
    goal.text.dataset.goal = ""
    document.body.append(goal.element)
    const binding = bindTimeline(document.body, session(), bookmarks)
    expect(document.querySelectorAll(".ocbm-bookmark")).toHaveLength(0)
    binding.dispose()
  })

  it("cancels a stale jump before routing in another session", async () => {
    const routing = vi.fn()
    const ctx = { sessions: { current: () => session("ses_b") }, router: { routing } } as unknown as Context
    await expect(reveal(ctx, promptBookmark, new AbortController().signal)).rejects.toMatchObject({ name: "AbortError" })
    expect(routing).not.toHaveBeenCalled()
  })

  it("stops a deep lookup as soon as the user switches away, even if they return", async () => {
    const active = session()
    let current = active
    const loadMore = vi.fn(async () => { current = session() })
    Object.assign(active.server.data.session.message, {
      get: () => undefined, list: () => [], sync: async () => {}, more: () => true, loading: () => false, loadMore,
    })
    const ctx = {
      sessions: { current: () => current },
      router: { routing: () => false, path: vi.fn() },
    } as unknown as Context
    await expect(reveal(ctx, promptBookmark, new AbortController().signal)).rejects.toMatchObject({ name: "AbortError" })
    expect(loadMore).toHaveBeenCalledOnce()
    expect(ctx.router.path).not.toHaveBeenCalled()
  })

  it("navigates through a compacted turn with no panel mounted, then back to the original prompt", async () => {
    const active = session()
    const saved = { ...sample, messageCreatedAt: 40, pinned: true, manualPosition: 0 }
    const earlier = { ...promptBookmark, messageCreatedAt: 10, manualPosition: 1 }
    const { bookmarks } = library([saved, earlier])
    const timeline = [
      { id: promptBookmark.messageID, type: "user", time: { created: 10 } },
      { id: "msg_tools", type: "assistant", time: { created: 20 } },
      { id: "msg_compaction", type: "compaction", time: { created: 30 } },
      { id: sample.messageID, type: "assistant", time: { created: 40 } },
      { id: "msg_end", type: "user", time: { created: 50 } },
    ]
    let start = 4
    const loadMore = vi.fn(async () => { start = Math.max(0, start - 1) })
    Object.assign(active.server.data.session.message, {
      list: () => timeline.slice(start),
      get: (_sid: string, id: string) => timeline.slice(start).find(m => m.id === id),
      more: () => start > 0, loading: () => false, loadMore, sync: async () => {},
    })
    Object.assign(active.server, {
      connected: true,
      client: { session: { message: { get: async ({ messageID }: { messageID: string }) =>
        timeline.find(m => m.id === messageID) } } },
    })
    const commands = new Map<string, Command>()
    const show = vi.fn(() => ({ dismiss: vi.fn() }))
    const ctx = {
      add: (_: unknown, command: Command) => commands.set(command.id, command),
      router: { routing: () => false, path: () => "/server/c2lkZWNhcg/session/ses_a" },
      sessions: { current: () => active }, dialogs: { active: () => false },
      signal: new AbortController().signal, toast: { show },
    } as unknown as Context
    const scroll = document.createElement("main")
    scroll.dataset.slot = "session-timeline-scroll"
    const viewport = document.createElement("div")
    viewport.className = "scroll-view__viewport"
    viewport.getBoundingClientRect = () => new DOMRect(0, 0, 600, 700)
    const move = vi.fn()
    viewport.scrollBy = move
    scroll.append(viewport)
    document.body.append(scroll)
    const question = promptRow()
    const response = row()
    for (const [part, y] of [[question, 100], [response, 500]] as const) {
      part.text.getBoundingClientRect = () => new DOMRect(10, y, 400, 40)
      part.text.getClientRects = () => [part.text.getBoundingClientRect()] as unknown as DOMRectList
      part.text.checkVisibility = () => true
    }
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    const onRoute = (event: MouseEvent) => {
      if (!(event.target instanceof HTMLAnchorElement)) return
      event.preventDefault()
      if (event.target.hash && start === 0) viewport.replaceChildren(question.element, response.element)
    }
    document.addEventListener("click", onRoute)
    const close = createRoot(dispose => {
      registerNavigation(ctx, bookmarks)
      return dispose
    })
    try {
      await commands.get("previous")!.run()
      expect(loadMore).toHaveBeenCalledTimes(4)
      expect(bookmarks.find(keyOf(saved))).toBe(saved)
      expect(move).toHaveBeenLastCalledWith({ top: 416, behavior: "instant" })
      await commands.get("previous")!.run()
      expect(move).toHaveBeenLastCalledWith({ top: 16, behavior: "instant" })
      await commands.get("next")!.run()
      expect(move).toHaveBeenLastCalledWith({ top: 416, behavior: "instant" })
      expect(show).not.toHaveBeenCalledWith(expect.objectContaining({ variant: "error" }))
    } finally {
      close()
      document.removeEventListener("click", onRoute)
    }
  })

  it.each([sample, promptBookmark])("scrolls to the exact message even with identical text ($messageID)", async item => {
    const saved = item.kind === "prompt" ? promptRow() : row()
    const other = item.kind === "prompt" ? promptRow("msg_998") : row("msg_999:text:0", "msg_998")
    const scroll = document.createElement("div")
    scroll.dataset.slot = "session-timeline-scroll"
    const viewport = document.createElement("div")
    viewport.className = "scroll-view__viewport"
    scroll.append(viewport)
    document.body.append(scroll)
    viewport.append(other.element)
    viewport.getBoundingClientRect = () => new DOMRect(0, 0, 600, 700)
    const move = vi.fn()
    viewport.scrollBy = move
    for (const [part, y] of [[saved, 400], [other, 120]] as const) {
      part.text.prepend(item.preview)
      part.text.getBoundingClientRect = () => new DOMRect(10, y, 400, 40)
      part.text.getClientRects = () => [part.text.getBoundingClientRect()] as unknown as DOMRectList
      part.text.checkVisibility = () => true
    }
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    const active = session()
    let loaded = false
    const loadMore = vi.fn(async () => { loaded = true })
    const sync = vi.fn(async () => {})
    Object.assign(active.server.data.session.message, {
      list: () => loaded ? [{ id: promptBookmark.messageID, type: "user" }, { id: sample.messageID, type: "assistant" }] : [],
      get: (_sid: string, id: string) => loaded ? { type: id === sample.messageID ? "assistant" : "user" } : undefined,
      more: () => !loaded, loading: () => false, loadMore, sync,
    })
    const ctx = {
      router: { routing: () => false, path: () => "/server/c2lkZWNhcg/session/ses_a" },
      sessions: { current: () => active },
    } as unknown as Context
    const onRoute = (event: MouseEvent) => {
      if (!(event.target instanceof HTMLAnchorElement)) return
      event.preventDefault()
      if (event.target.hash === "#message-msg_000" && loaded) viewport.prepend(saved.element)
    }
    document.addEventListener("click", onRoute)
    try {
      await reveal(ctx, item, new AbortController().signal)
      expect(sync).toHaveBeenCalledOnce()
      expect(loadMore).toHaveBeenCalledOnce()
      expect(move).toHaveBeenCalledWith({ top: 316, behavior: "instant" })
      expect(document.querySelector("a")).toBeNull()
    } finally {
      document.removeEventListener("click", onRoute)
    }
  })
})
