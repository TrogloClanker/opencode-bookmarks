// @vitest-environment jsdom
import {
  Command, MenuItem, Panel, type Context, type IconName, type MountedSession, type OS, type SessionPanelMenuItem, type SessionScreen, type Ui,
} from "@opencode/plugin/gui"
import { createSignal, For } from "solid-js"
import { render } from "solid-js/web"
import { afterEach, describe, expect, it, vi } from "vitest"
import { bookmarkColors, keyOf } from "../src/bookmarks"
import { registerBookmarksPanel } from "../src/panel"
import { defaultView, type SessionView, type View } from "../src/order"
import { library, promptBookmark, sample, session } from "./fixtures"

// Keep the panel's real Solid render, replacing only the host's UI primitives.
const ui: Pick<Ui, "Button" | "Icon" | "Menu" | "TextInput"> = {
  Icon: props => <svg data-icon={props.name} data-size={props.size} />,
  Button: props => <button disabled={props.disabled} onClick={props.onClick}>{props.children}</button>,
  Menu: props => <For each={props.items}>{entry =>
    entry.type === "group" ? (
      <div role="group" aria-label={entry.label}>
        <For each={entry.items}>{item =>
          <button disabled={item.disabled} data-icon={item.icon} onClick={item.onSelect}>{item.label}</button>
        }</For>
      </div>
    ) : entry.type !== "separator" &&
      <button disabled={entry.disabled} data-icon={entry.icon} onClick={entry.onSelect}>{entry.label}</button>
  }</For>,
  TextInput: props => <input aria-label={props.label} value={props.value}
    onInput={event => props.onInput(event.currentTarget.value)} />,
}

function setup(os: OS = "macos") {
  const [current, route] = createSignal<MountedSession | undefined>(session())
  const { bookmarks, events } = library()
  const jump = vi.fn()
  const copy = vi.fn()
  const views = new Map<string, ReturnType<SessionView>>()
  const sessionView: SessionView = session => {
    const key = JSON.stringify([session.server.id, session.id])
    const cached = views.get(key)
    if (cached) return cached
    const [value, set] = createSignal<View>(defaultView)
    const store: ReturnType<SessionView> = {
      get value() { return value() },
      update(edit) {
        const draft = { ...value() }
        edit(draft)
        set(draft)
      },
    }
    views.set(key, store)
    return store
  }
  const confirm = vi.fn(async () => false)
  const layout = { open: vi.fn(), hide: vi.fn(), state: vi.fn(() => "closed"), narrow: vi.fn(() => false) }
  let panel!: Panel
  let menu!: SessionPanelMenuItem
  let command!: Command
  const ctx = {
    id: "test-plugin", ui, layout, desktop: { os }, sessions: { current }, dialogs: { confirm, active: () => false },
    add(registry: unknown, contribution: unknown) {
      if (registry === Panel) panel = contribution as Panel
      if (registry === MenuItem) menu = contribution as SessionPanelMenuItem
      if (registry === Command) command = contribution as Command
    },
  } as unknown as Context
  const icons = {
    bookmark: "test-plugin:bookmark" as IconName,
    pushpin: "test-plugin:pushpin" as IconName,
    sortDot: "test-plugin:sortDot" as IconName,
  }
  registerBookmarksPanel(ctx, bookmarks, icons, jump, copy, sessionView)
  const screen = {} as SessionScreen
  const tabs = (...open: string[]) => panel.list({ open, screen, session: current()! })
  const mount = () => {
    const tab = tabs(panel.id)[0]
    return render(() => panel.render({ tab, screen, get session() { return current()! } }), document.body)
  }
  return { panel, menu, command, current, layout, tabs, mount, bookmarks, route, jump, copy, events, confirm, sessionView }
}

function click(label: string) {
  Array.from(document.querySelectorAll("button")).find(b => b.textContent === label)!.click()
}

afterEach(() => document.body.replaceChildren())

describe("Bookmarks panel", () => {
  it("keeps all four sort labels aligned with one check and three dots as the sort changes", () => {
    const { bookmarks, mount } = setup()
    bookmarks.add(sample)
    const dispose = mount()
    try {
      const options = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[aria-label="Sort by"] button'))
      expect(options()).toHaveLength(4)
      for (const active of [0, 1, 2, 3, 0]) {
        options()[active].click()
        expect(options().map(button => button.dataset.icon)).toEqual(
          [0, 1, 2, 3].map(index => index === active ? "check" : "test-plugin:sortDot"),
        )
      }
    } finally { dispose() }
  })

  it("remembers per-session filters, sort and compact settings across remounts, including empty filters", () => {
    const { bookmarks, mount, route, current, sessionView } = setup()
    const old = { ...sample, title: "Test", color: "red" as const }
    for (const item of [old, promptBookmark, { ...old, sessionID: "other" }]) bookmarks.add(item)
    const first = () => document.querySelector(".ocbm-title")?.textContent
    let dispose = mount()
    try {
      expect(first()).toBe(promptBookmark.preview)
      click("Oldest saved")
      expect(first()).toBe(old.title)
      click("Compact view")
      expect(document.querySelector(".ocbm-panel[data-compact]")).toBeTruthy()
      expect(document.querySelector(".ocbm-preview")).toBeNull()
      expect(document.querySelector(".ocbm-open")?.ariaLabel).toContain(old.preview)
      expect(document.querySelector(".ocbm-kind")?.textContent).toBe("Response")
      click("Prompts1")
      route(session("other"))
      expect(document.querySelector(".ocbm-panel[data-compact]")).toBeNull()
      expect(first()).toBe(old.title)
      click("Prompts0")
      expect(document.body.textContent).toContain("No saved prompts")
      route(session())
      expect(sessionView(current()!).value).toEqual({ filter: "prompt", sort: "oldest", compact: true })
      dispose()
      dispose = mount()
      expect(first()).toBe(promptBookmark.preview)
      expect(document.querySelector(".ocbm-panel[data-compact]")).toBeTruthy()
      route(session("other"))
      expect(document.body.textContent).toContain("No saved prompts")
    } finally { dispose() }
  })

  it("cancels pending focus changes when the editor closes", () => {
    const { mount, bookmarks } = setup()
    bookmarks.add(sample)
    const dispose = mount()
    const frame = vi.spyOn(window, "requestAnimationFrame")
    const cancel = vi.spyOn(window, "cancelAnimationFrame")
    try {
      click("Rename")
      const pending = frame.mock.results.at(-1)?.value
      expect(pending).toBeDefined()
      click("Cancel")
      expect(cancel).toHaveBeenCalledWith(pending)
    } finally {
      dispose()
      frame.mockRestore()
      cancel.mockRestore()
    }
  })

  it("pins and copies the source from either menu without jumping, then unpins", () => {
    const { mount, bookmarks, copy, jump } = setup()
    bookmarks.add(sample)
    bookmarks.add(promptBookmark)
    const dispose = mount()
    try {
      click("Copy prompt")
      click("Copy response")
      expect(copy.mock.calls).toEqual([[promptBookmark], [sample]])
      expect(jump).not.toHaveBeenCalled()
      click("Oldest saved")
      const pinAction = () => document.querySelector<HTMLButtonElement>('.ocbm-row button[data-icon="test-plugin:pushpin"]')
      expect(pinAction()?.textContent).toBe("Pin")
      click("Pin")
      click("Newest saved")
      expect(document.querySelector(".ocbm-title")?.textContent).toBe(sample.preview)
      expect(document.querySelector('.ocbm-pin svg[data-icon="test-plugin:pushpin"][data-size="normal"]')).toBeTruthy()
      expect(pinAction()?.textContent).toBe("Unpin")
      click("Unpin")
      expect(document.querySelector(".ocbm-title")?.textContent).toBe(promptBookmark.preview)
    } finally { dispose() }
  })

  it("supports manual menu moves, canceled drags and drops from handles", () => {
    const { mount, bookmarks } = setup()
    bookmarks.add(sample)
    bookmarks.add(promptBookmark)
    const dispose = mount()
    const rows = () => Array.from(document.querySelectorAll(".ocbm-row"))
    const first = () => rows()[0].querySelector(".ocbm-title")?.textContent
    const drag = (el: Element, type: string) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
    try {
      expect(document.querySelector(".ocbm-handle")).toBeNull()
      click("Manual")
      click("Move down")
      expect(first()).toBe(sample.preview)
      const handle = rows()[0].querySelector(".ocbm-handle")!
      drag(handle, "dragstart")
      drag(rows()[1], "dragover")
      expect(rows()[1].getAttribute("data-drop")).toBe("after")
      drag(handle, "dragend")
      expect(first()).toBe(sample.preview)
      drag(handle, "dragstart")
      drag(rows()[1], "dragover")
      drag(rows()[1], "drop")
      expect(first()).toBe(promptBookmark.preview)
      expect(document.querySelector("[data-drop]")).toBeNull()
      click("Select bookmarks")
      expect(document.querySelector(".ocbm-handle")).toBeNull()
      click("Cancel")
      click("Pin")
      expect(document.querySelector(".ocbm-handle")).toBeNull()
    } finally { dispose() }
  })

  it("switches rows to selection, recolors visible prompts together and resets mixed colors", () => {
    const { mount, bookmarks, jump } = setup()
    const prompt2 = { ...promptBookmark, messageID: "msg_2", partID: "msg_2", title: "Pinned", pinned: true }
    for (const item of [sample, promptBookmark, prompt2]) bookmarks.add(item)
    const dispose = mount()
    try {
      click("Prompts2")
      click("Select bookmarks")
      const button = (label: string) => Array.from(document.querySelectorAll("button")).find(el => el.textContent === label)!
      expect(button("Change color").disabled).toBe(true)
      expect(button("Remove selected").disabled).toBe(true)
      document.querySelector<HTMLButtonElement>(".ocbm-open")!.click()
      expect(jump).not.toHaveBeenCalled()
      expect(document.querySelectorAll(".ocbm-select:checked")).toHaveLength(1)
      click("Select all visible")
      expect(document.body.textContent).toContain("2 selected")
      click("Deselect all")
      expect(button("Remove selected").disabled).toBe(true)
      click("Select all visible")
      click("Change color")
      document.querySelector<HTMLButtonElement>('[aria-label="Green"]')!.click()
      expect(bookmarks.find(keyOf(sample))).toEqual(sample)
      expect(bookmarks.find(keyOf(prompt2))).toMatchObject({ title: "Pinned", pinned: true, color: "green" })
      expect(bookmarks.find(keyOf(promptBookmark))?.color).toBe("green")
      bookmarks.setColor(keyOf(promptBookmark), "red")
      click("Select bookmarks")
      click("Select all visible")
      click("Change color")
      document.querySelector<HTMLButtonElement>('[aria-label="Reset bookmark color"]')!.click()
      expect(bookmarks.find(keyOf(prompt2))).toEqual(prompt2)
      expect(bookmarks.find(keyOf(promptBookmark))).toEqual(promptBookmark)
    } finally { dispose() }
  })

  it("clears selection on Escape, filter, deletion, session switch or panel close", () => {
    const { mount, bookmarks, route } = setup()
    for (const item of [sample, promptBookmark, { ...sample, sessionID: "other" }]) bookmarks.add(item)
    let dispose = mount()
    try {
      click("Select bookmarks")
      click("Select all visible")
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
      expect(document.querySelector(".ocbm-selection")).toBeNull()
      click("Select bookmarks")
      click("Prompts1")
      expect(document.querySelector(".ocbm-selection")).toBeNull()
      click("All2")
      click("Select bookmarks")
      document.querySelector<HTMLInputElement>(".ocbm-select")!.click()
      expect(document.body.textContent).toContain("1 selected")
      bookmarks.forget(sample.server, sample.sessionID, promptBookmark.messageID)
      expect(document.body.textContent).toContain("0 selected")
      route(session("other"))
      expect(document.querySelector(".ocbm-selection")).toBeNull()
      click("Select bookmarks")
      dispose()
      dispose = mount()
      expect(document.querySelector(".ocbm-selection")).toBeNull()
    } finally { dispose() }
  })

  it("confirms only the selected snapshot, ignores new saves and undoes the batch once", async () => {
    const { mount, bookmarks, confirm, events } = setup()
    const first = { ...promptBookmark, title: "Pin", pinned: true, manualPosition: 2, color: "blue" as const }
    const second = { ...first, pinned: false, manualPosition: 1, partID: "msg_2", messageID: "msg_2", savedAt: 160 }
    const other = { ...first, sessionID: "other" }
    for (const row of [first, second, sample, other]) bookmarks.add(row)
    const original = bookmarks.items
    const dispose = mount()
    try {
      click("Select bookmarks")
      const inputs = document.querySelectorAll<HTMLInputElement>(".ocbm-select")
      inputs[0].click()
      inputs[1].click()
      click("Remove selected")
      await Promise.resolve()
      expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Remove 2 selected bookmarks?", danger: true }))
      expect(bookmarks.items).toHaveLength(4)
      confirm.mockResolvedValue(true)
      click("Remove selected")
      const fresh = { ...sample, messageID: "msg_4", partID: "msg_4:text:2" }
      bookmarks.add(fresh)
      const appended = bookmarks.find(keyOf(fresh))!
      await vi.waitFor(() => expect(bookmarks.items).toHaveLength(3))
      expect(bookmarks.items.map(keyOf)).toEqual(expect.arrayContaining([sample, other, fresh].map(keyOf)))
      expect(events).toHaveLength(1)
      events[0].actions![0].run()
      expect(bookmarks.items).toEqual(expect.arrayContaining([...original, appended]))
    } finally { dispose() }
  })

  it("uses a single native side tab from the empty launcher and + menu", () => {
    const { panel, menu, layout, current, tabs, route } = setup()
    expect(panel.region).toBe("side")
    expect(menu).toMatchObject({ menu: "session.panel", title: "Bookmarks", icon: "test-plugin:bookmark", opened: false })
    expect(menu.primary).toBeUndefined()
    expect(menu.keybind).toBe("test-plugin.toggle")
    expect(tabs()).toEqual([])
    menu.run()
    expect(layout.open).toHaveBeenCalledWith("test-plugin:bookmarks", current(), { tab: "select" })
    layout.state.mockReturnValue("visible")
    expect(menu.opened).toBe(true)
    const tab = tabs("bookmarks")[0]
    expect(tab.title).toBe("Bookmarks")
    expect(tabs("bookmarks", "bookmarks")).toHaveLength(1)
    expect(tabs("bookmarks")[0]).toBe(tab)
    route(session("two"))
    menu.run()
    expect(layout.open).toHaveBeenLastCalledWith("test-plugin:bookmarks", current(), { tab: "select" })
    expect(layout.hide).not.toHaveBeenCalled()
  })

  it.each([
    ["macos", "ctrl+meta+k"],
    ["windows", "ctrl+shift+k"],
    ["linux", "ctrl+shift+k"],
  ] as const)("uses the native %s shortcut for the same session command and launcher", (os, bind) => {
    const { command, menu } = setup(os)
    expect(command).toMatchObject({
      id: "toggle", title: "Toggle Bookmarks", section: "session", bind, enabled: true, editable: true,
    })
    expect(command.hidden).toBeUndefined()
    expect(menu.keybind).toBe(`test-plugin.${command.id}`)
  })

  it("leaves shortcuts in the browser and terminal to their respective panels", () => {
    const { command, layout } = setup()
    for (const attrs of ['data-component="terminal"', 'id="browser-panel"', 'data-browser-popup']) {
      document.body.innerHTML = `<div ${attrs}><input></div>`
      document.querySelector("input")!.focus()
      expect(command.run()).toBe(false)
    }
    expect(layout.open).not.toHaveBeenCalled()
    expect(layout.hide).not.toHaveBeenCalled()
  })

  it.each(["closed", "open", "active"])("selects Bookmarks when its state is %s", state => {
    const { command, current, layout } = setup()
    layout.state.mockReturnValue(state)
    command.run()
    expect(layout.state).toHaveBeenCalledWith("test-plugin:bookmarks", current())
    expect(layout.open).toHaveBeenCalledExactlyOnceWith("test-plugin:bookmarks", current(), { tab: "select" })
    expect(layout.hide).not.toHaveBeenCalled()
  })

  it("hides a visible pane without closing tabs and follows the current session on the next press", () => {
    const { command, current, layout, route } = setup()
    layout.state.mockReturnValue("visible")
    command.run()
    expect(layout.hide).toHaveBeenCalledExactlyOnceWith("test-plugin:bookmarks", current())
    expect(layout.open).not.toHaveBeenCalled()
    route(session("ses_other"))
    layout.state.mockReturnValue("closed")
    command.run()
    expect(layout.open).toHaveBeenCalledExactlyOnceWith("test-plugin:bookmarks", current(), { tab: "select" })
  })

  it("yields the shortcut when there is no session side panel", () => {
    const { command, layout, route } = setup()
    route(undefined)
    expect(command.enabled).toBe(false)
    expect(command.run()).toBe(false)
    route(session())
    layout.narrow.mockReturnValue(true)
    expect(command.enabled).toBe(false)
    expect(command.run()).toBe(false)
    expect(layout.open).not.toHaveBeenCalled()
    expect(layout.hide).not.toHaveBeenCalled()
    layout.narrow.mockReturnValue(false)
    expect(command.enabled).toBe(true)
  })

  it("keeps the list mounted and shows only the current tab's prompts and responses", () => {
    const { mount, route, bookmarks, jump } = setup()
    const dispose = mount()
    try {
      const panel = document.querySelector(".ocbm-panel")
      expect(panel?.textContent).toContain("No bookmarks yet")
      bookmarks.add(sample)
      expect(panel?.querySelector(".ocbm-filters")?.ariaLabel).toBe("1 bookmark in this session")
      const second = { ...sample, sessionID: "ses_2", title: "Another session", savedAt: 125 }
      bookmarks.add(second)
      expect(panel?.textContent).not.toContain(second.title)
      bookmarks.add(promptBookmark)
      const rows = document.querySelectorAll<HTMLButtonElement>(".ocbm-open")
      expect(rows).toHaveLength(2)
      expect(panel?.querySelector(".ocbm-filters")?.ariaLabel).toBe("2 bookmarks in this session")
      expect(rows[0].querySelector(".ocbm-kind")?.textContent).toBe("Prompt")
      expect(rows[1].querySelector(".ocbm-kind")?.textContent).toBe("Response")
      expect(panel?.textContent).not.toContain(sample.sessionTitle)
      rows[0].click()
      expect(jump).toHaveBeenCalledWith(promptBookmark)
      expect(panel?.isConnected).toBe(true)
      click("Rename")
      route(session("ses_2"))
      expect(document.querySelector("input")).toBeNull()
      expect(panel?.textContent).not.toContain(promptBookmark.preview)
      expect(panel?.textContent).toContain(second.title)
      route(session("ses_empty"))
      expect(panel?.textContent).not.toContain(sample.preview)
      expect(panel?.textContent).toContain("No bookmarks yet")
      route(session())
      expect(document.querySelectorAll(".ocbm-open")).toHaveLength(2)
      expect(document.querySelector("input")).toBeNull()
    } finally { dispose() }
  })

  it("separates prompts and replies with live counts", () => {
    const { mount, route, bookmarks, jump, events } = setup()
    const reply = { ...sample, partID: "msg_002:text:0", messageID: "msg_002", savedAt: 125 }
    const other = { ...promptBookmark, sessionID: "ses_other" }
    for (const item of [sample, promptBookmark, reply, other]) bookmarks.add(item)
    const dispose = mount()
    const filters = () => Array.from(document.querySelectorAll<HTMLButtonElement>(".ocbm-filters button"))
    const rows = () => Array.from(document.querySelectorAll<HTMLButtonElement>(".ocbm-open"))
    try {
      expect(filters().map(el => el.textContent)).toEqual(["All3", "Prompts1", "Responses2"])
      expect(filters()[0].ariaPressed).toBe("true")
      filters()[1].click()
      expect(rows()).toHaveLength(1)
      rows()[0].click()
      expect(jump).toHaveBeenLastCalledWith(promptBookmark)
      click("Remove")
      expect(document.body.textContent).toContain("No saved prompts")
      expect(filters()[1].ariaPressed).toBe("true")
      events[0].actions![0].run()
      expect(rows()).toHaveLength(1)
      filters()[2].click()
      expect(rows()).toHaveLength(2)
      rows()[0].click()
      expect(jump).toHaveBeenLastCalledWith(reply)
      rows()[1].click()
      expect(jump).toHaveBeenLastCalledWith(sample)
      filters()[0].click()
      expect(rows()).toHaveLength(3)
      filters()[2].click()
      route(session("ses_other"))
      expect(filters()[0].ariaPressed).toBe("true")
      expect(rows()).toHaveLength(1)
    } finally { dispose() }
  })

  it("lists prompts, responses and then all bookmarks, disabling empty groups", () => {
    const { mount, bookmarks, confirm } = setup()
    bookmarks.add(sample)
    const dispose = mount()
    try {
      const sections = Array.from(document.querySelectorAll('.ocbm-toolbar [role="group"]:not(.ocbm-filters)'))
      expect(sections.map(section => section.ariaLabel)).toEqual(["Sort by", "Other options", "Cleanup"])
      expect(Array.from(sections[0].querySelectorAll("button"), b => b.textContent)).toEqual([
        "Newest saved", "Oldest saved", "Conversation order", "Manual",
      ])
      expect(Array.from(sections[1].querySelectorAll("button"), b => b.textContent)).toEqual([
        "Compact view", "Select bookmarks",
      ])
      const actions = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.ocbm-toolbar [aria-label="Cleanup"] button'))
      expect(actions().map(button => button.textContent)).toEqual([
        "Remove All Prompt Bookmarks", "Remove All Response Bookmarks", "Remove All",
      ])
      expect(actions().map(button => button.disabled)).toEqual([true, false, false])
      actions()[0].click()
      expect(confirm).not.toHaveBeenCalled()
      bookmarks.add(promptBookmark)
      expect(actions().map(button => button.disabled)).toEqual([false, false, false])
      bookmarks.forget(sample.server, sample.sessionID, sample.messageID)
      expect(actions().map(button => button.disabled)).toEqual([false, true, false])
    } finally { dispose() }
  })

  it.each([
    ["Remove All Prompt Bookmarks", "prompt", 2],
    ["Remove All Response Bookmarks", "response", 1],
  ] as const)("limits %s to its own kind, even under the opposite filter", async (label, kind, filterIndex) => {
    const { mount, bookmarks, confirm, events } = setup()
    const firstReply = { ...sample, title: "First reply", color: "red" as const }
    const reply = { ...sample, partID: "msg_002:text:0", messageID: "msg_002", savedAt: 126 }
    const prompt = { ...promptBookmark, title: "Question", color: "cyan" as const }
    const secondPrompt = { ...prompt, partID: "msg_003", messageID: "msg_003", savedAt: 127 }
    const other = { ...prompt, sessionID: "ses_other" }
    const remote = { ...sample, server: "other" }
    for (const item of [firstReply, reply, prompt, secondPrompt, other, remote]) bookmarks.add(item)
    const initial = bookmarks.items
    const dispose = mount()
    try {
      document.querySelectorAll<HTMLButtonElement>(".ocbm-filters button")[filterIndex].click()
      click(label)
      await Promise.resolve()
      expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
        title: `Remove all 2 ${kind} bookmarks in this session?`, danger: true,
        description: expect.stringContaining("hidden by the current filter"),
      }))
      expect(bookmarks.items).toEqual(initial)
      expect(events).toHaveLength(0)
      confirm.mockResolvedValue(true)
      click(label)
      await vi.waitFor(() => expect(bookmarks.items).toHaveLength(4))
      expect(bookmarks.forSession(session())).toEqual(kind === "prompt" ? [reply, firstReply] : [secondPrompt, prompt])
      expect(bookmarks.items).toEqual(expect.arrayContaining([other, remote]))
      expect(events).toHaveLength(1)
      events[0].actions![0].run()
      expect(bookmarks.forSession(session())).toEqual([secondPrompt, reply, prompt, firstReply])
    } finally { dispose() }
  })

  it("confirms the whole session even when showing only prompts, and allows one Undo", async () => {
    const { mount, bookmarks, confirm, events } = setup()
    const other = { ...sample, sessionID: "another" }
    bookmarks.add(other)
    const dispose = mount()
    try {
      expect(document.body.textContent).not.toContain("Remove All")
      bookmarks.add(sample)
      bookmarks.add(promptBookmark)
      document.querySelectorAll<HTMLButtonElement>(".ocbm-filters button")[1].click()
      expect(document.querySelectorAll(".ocbm-open")).toHaveLength(1)
      click("Remove All")
      await Promise.resolve()
      expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
        title: "Remove all 2 bookmarks in this session?", danger: true, confirm: "Remove all",
        description: expect.stringContaining("hidden by the current filter"),
      }))
      expect(events).toHaveLength(0)
      expect(bookmarks.items).toHaveLength(3)
      confirm.mockResolvedValue(true)
      click("Remove All")
      await vi.waitFor(() => expect(bookmarks.items).toEqual([other]))
      expect(document.body.textContent).toContain("No bookmarks yet")
      expect(events).toHaveLength(1)
      events[0].actions![0].run()
      expect(bookmarks.forSession(session())).toHaveLength(2)
      expect(document.querySelectorAll(".ocbm-open")).toHaveLength(1)
      expect(document.querySelectorAll(".ocbm-filters button")[1].ariaPressed).toBe("true")
      click("All2")
      expect(document.querySelectorAll(".ocbm-open")).toHaveLength(2)
    } finally { dispose() }
  })

  it("protects new bookmarks and ignores confirmations from a different session visit", async () => {
    const { mount, bookmarks, confirm, route } = setup()
    bookmarks.add(sample)
    const dispose = mount()
    try {
      confirm.mockResolvedValue(true)
      click("Remove All")
      bookmarks.add(promptBookmark)
      await vi.waitFor(() => expect(bookmarks.items).toEqual([promptBookmark]))
      const other = { ...sample, sessionID: "another" }
      bookmarks.add(other)
      click("Remove All")
      route(session("another"))
      await Promise.resolve()
      expect(bookmarks.items).toEqual([promptBookmark, other])
    } finally { dispose() }
  })

  it.each([sample, promptBookmark])("colors all bookmark text and can reset it ($messageID)", item => {
    const { mount, bookmarks, jump } = setup()
    bookmarks.add(item)
    const dispose = mount()
    const color = (selector: string) => document.querySelector(selector)?.closest<HTMLElement>("[data-ocbm-color]")?.dataset.ocbmColor
    try {
      click("Bookmark color")
      const swatches = document.querySelectorAll<HTMLButtonElement>(".ocbm-swatch")
      expect(Array.from(swatches).map(el => el.dataset.ocbmColor)).toEqual(bookmarkColors)
      expect(swatches).toHaveLength(8)
      swatches[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
      expect(document.querySelector(".ocbm-colors")).toBeNull()
      expect(color(".ocbm-title")).toBeUndefined()
      click("Bookmark color")
      document.querySelector<HTMLButtonElement>('[aria-label="Blue"]')!.click()
      expect(color(".ocbm-title")).toBe("blue")
      expect(color(".ocbm-kind")).toBe("blue")
      expect(document.querySelector(".ocbm-colors")).toBeNull()
      bookmarks.rename(keyOf(item), "Custom title")
      for (const selector of [".ocbm-title", ".ocbm-preview", ".ocbm-kind"]) {
        expect(color(selector)).toBe("blue")
      }
      expect(color(".ocbm-row")).toBeUndefined()
      click("Reset to default title")
      expect(color(".ocbm-title")).toBe("blue")
      click("Bookmark color")
      expect(document.querySelector('[aria-label="Blue"]')?.ariaPressed).toBe("true")
      document.querySelector<HTMLButtonElement>('[aria-label="Reset bookmark color"]')!.click()
      expect(color(".ocbm-title")).toBeUndefined()
      expect(color(".ocbm-kind")).toBeUndefined()
      expect(jump).not.toHaveBeenCalled()
    } finally { dispose() }
  })

  it.each([sample, promptBookmark])("allows resetting a custom title only while one is set ($messageID)", item => {
    const { mount, bookmarks, events } = setup()
    bookmarks.add(item)
    const dispose = mount()
    try {
      expect(document.body.textContent).not.toContain("Reset to default title")
      click("Rename")
      expect(document.querySelector('[role="dialog"]')).toBeNull()
      click("Cancel")
      expect(document.querySelector("input")).toBeNull()
      click("Rename")
      const input = document.querySelector<HTMLInputElement>('.ocbm-panel input[aria-label="Rename bookmark"]')!
      input.value = "Startup"
      input.dispatchEvent(new Event("input", { bubbles: true }))
      click("Save")
      expect(document.querySelector(".ocbm-title")?.textContent).toBe("Startup")
      expect(document.querySelector(".ocbm-preview")?.textContent).toBe(item.preview)
      expect(document.body.textContent).toContain("Reset to default title")
      click("Remove")
      expect(document.querySelector(".ocbm-open")).toBeNull()
      events[0].actions![0].run()
      expect(document.querySelector(".ocbm-title")?.textContent).toBe("Startup")
      click("Reset to default title")
      expect(document.querySelector(".ocbm-title")?.textContent).toBe(item.preview)
      expect(document.querySelector(".ocbm-preview")).toBeNull()
      expect(document.body.textContent).not.toContain("Reset to default title")
      click("Rename")
      bookmarks.remove(keyOf(item))
      events[1].actions![0].run()
      expect(document.querySelector("input")).toBeNull()
    } finally { dispose() }
  })
})
