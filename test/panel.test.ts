import { expect, it } from "vitest"
import { keyOf } from "../src/bookmarks"
import { registerPanel } from "../src/panel"
import { bookmarkColors } from "../src/model"
import { host, legacyStore } from "./host"
import { promptBookmark, sample } from "./fixtures"

interface Control {
  checked?: boolean
  label?: string
  help?: string
  text?: string
  key?: string
  icon?: string
  disabled?: boolean
  children?: Control[]
  onPress?: () => unknown
  onDrop?: UiHandler
  data?: string
  pb?: number
  gap?: number
  onKey?: () => void
  keys?: string[]
  fill?: string
  source?: string
  color?: string
  h?: number | string
  selectable?: boolean
  focusGroup?: boolean
  focusReturn?: string
  scrollToIndex?: number
}

const rowKey = "bookmark-row-" + sample.partID + "-options"
const promptKey = "bookmark-row-" + promptBookmark.partID + "-options"
const pickerKey = "bookmark-color-picker"

function setup() {
  const h = host([sample, promptBookmark, { ...sample, sessionID: "other" }])
  const nodes: Control[] = []
  const record = (props: Control, children: Control[] = []) => {
    const node = { ...props, children: children.filter(Boolean) }
    nodes.push(node)
    return node
  }
  const ui = {
    row: record, box: record, col: record, frame: record, button: record, iconButton: record, checkbox: record,
    dragItem: record, dropZone: record,
    text: (text: string, props: Control) => record({ text, ...props }), markdown: record,
    icon: (icon: string) => record({ icon }), hex: (text: string) => text,
    virtualList: (p: UiVirtualListProps) => {
      record({ key: p.key, gap: p.gap, scrollToIndex: p.scrollToIndex })
      for (let i = 0; i < p.count; i++) p.renderRow(i)
    },
  }
  registerPanel(h.ctx, ui as unknown as UiLibrary, h.bookmarks, h.nav)
  const view = { dark: true, Memo: (_k: string, _v: unknown, build: () => unknown) => build() } as View
  function render(dark = true, placement: PanelProps["placement"] = "side") {
    h.theme.dark = dark
    nodes.length = 0
    h.panels.bookmarks.render({ ...view, dark }, { sessionId: sample.sessionID, placement } as PanelProps)
    return [...nodes]
  }
  function menu() {
    nodes.length = 0
    const open = h.opened()
    if (open) h.popovers[open.id].render(view, { data: open.data })
    return [...nodes]
  }
  function item(id: string) {
    return menu().find(n => n.key === "bookmark-menu-" + id)
  }
  async function press(key: string, action?: string) {
    const control = render().find(n => n.key === key || n.text === key)
    expect(control?.onPress).toBeDefined()
    await control!.onPress!()
    if (!action) return
    const button = item(action)
    expect(button?.onPress).toBeDefined()
    await button!.onPress!()
  }
  return { ...h, render, press, menu, item }
}

it("keeps the existing panel in the More drawer, sized for short and tall windows", () => {
  const h = setup()
  expect(h.panels.bookmarks.mobile).toMatchObject({ title: "Bookmarks", kind: "drawer" })
  expect(h.panels.bookmarks.title).toBe("Bookmarks")
  const slot = h.slots["bookmark-drawer-size"]
  expect(slot.at).toBe("window.bottom")
  h.services.Layout.Narrow.mockReturnValue(true)
  for (const [height, expected] of [[406, 264], [866, 460], [510, 342]]) {
    expect(slot.render({} as View, { height })).toBeNull()
    const nodes = h.render(true, "mobile")
    expect(nodes.at(-1)?.h).toBe(expected)
    expect(nodes.some(n => n.text === "All  2")).toBe(true)
  }
  expect(h.render().at(-1)?.h).toBe("full")
})

it("offers the same reader from the eye and menu without jumping, even in compact view", async () => {
  const h = setup()
  h.read.mockResolvedValue({ ok: true, json: { data: { id: promptBookmark.messageID, type: "user", text: "Full prompt text" } } })
  await h.press("bookmarks-options", "compact")
  const key = "bookmark-row-" + promptBookmark.partID
  const buttons = h.render().filter(n => n.icon === "eye")
  expect(buttons).toHaveLength(2)
  expect(buttons[0]).toMatchObject({ label: "View full message", help: "View full message" })
  await h.press(key + "-view")
  expect(h.render().some(n => n.text === "Full prompt text")).toBe(true)
  expect(h.opened()).toBeUndefined()
  expect(h.scroll).not.toHaveBeenCalled()
  await h.press("Back to bookmarks")
  await h.press(promptKey)
  expect(h.item("view")?.label).toBe("View full message")
  await h.item("view")!.onPress!()
  expect(h.nav.reader()?.text).toBe("Full prompt text")
  await h.press("Back to bookmarks")
  await h.press(key + "-jump")
  expect(h.scroll).toHaveBeenCalledWith(promptBookmark.sessionID, promptBookmark.messageID, { highlight: true })
})

it("hides reader buttons in selection mode and ignores stale presses", async () => {
  const h = setup()
  const view = h.render().find(n => n.icon === "eye")!.onPress!
  await h.press("bookmarks-options", "select")
  h.read.mockClear() // The options menu checks for a v1 import.
  expect(h.render().some(n => n.icon === "eye")).toBe(false)
  await view()
  await h.press("Done")
  h.route.Fire()
  await view()
  expect(h.read).not.toHaveBeenCalled()
})

it("releases the full reader when a save disappears, without waiting for a render", async () => {
  const h = setup()
  h.read.mockResolvedValue({ ok: true, json: { data: {
    id: promptBookmark.messageID, type: "user", text: "Full message",
  } } })
  await h.press("bookmark-row-" + promptBookmark.partID + "-view")
  h.bookmarks.rename(keyOf(promptBookmark), "Edited")
  expect(h.nav.reader()?.text).toBe("Full message")
  h.bookmarks.forget(promptBookmark.server, promptBookmark.sessionID, promptBookmark.messageID)
  expect(h.nav.reader()).toBeUndefined()
  expect(h.render().some(n => n.text === "Full message")).toBe(false)
})

it("renders the original answer as Markdown and copies the unmodified source", async () => {
  const h = setup()
  const text = "  ## Title\n\n**Formatted**\n\n```ts\nconst n = 2\n```\n"
  h.read.mockResolvedValue({ ok: true, json: { data: { id: sample.messageID, type: "assistant", content: [{ type: "text", text }] } } })
  await h.press("bookmark-row-" + sample.partID + "-view")
  const nodes = h.render()
  expect(nodes.find(n => n.text === "Back to bookmarks")?.icon).toBe("reset")
  expect(nodes.find(n => n.text === "Copy")?.icon).toBe("copy")
  expect(nodes.find(n => n.key === "bookmark-markdown")).toMatchObject({ source: text, selectable: true })
  await h.press("Copy")
  expect(h.services.System.CopyText).toHaveBeenCalledWith(text)
  await h.press("Back to bookmarks")
  expect(h.render().some(n => n.key === "filter-all")).toBe(true)
})

it("shows file names in the drawer and omits Copy for a prompt without text", async () => {
  const h = setup()
  h.services.Layout.Narrow.mockReturnValue(true)
  h.read.mockResolvedValue({ ok: true, json: { data: {
    id: promptBookmark.messageID, type: "user", files: [{ name: "notes.md" }, { name: " " }],
  } } })
  await h.press("bookmark-row-" + promptBookmark.partID + "-view")
  const nodes = h.render(true, "mobile")
  expect(nodes.map(n => n.text)).toEqual(expect.arrayContaining(["Attachments", "notes.md", "Attachment 2"]))
  expect(nodes.find(n => n.text === "Back to bookmarks")?.icon).toBe("reset")
  expect(nodes.some(n => n.text === "Copy" || n.icon === "copy")).toBe(false)
  expect(h.services.Layout.OpenPanel).not.toHaveBeenCalled()
  expect(h.services.Toast.Info).not.toHaveBeenCalled()
  await h.press("Back to bookmarks")
  await h.press(promptKey, "copy")
  expect(h.services.System.CopyText).not.toHaveBeenCalled()
  expect(h.services.Toast.Info).toHaveBeenCalledWith(expect.stringContaining("only contains attachments"))
})

it("displays prompts literally alongside attachments and copies just the original text", async () => {
  const h = setup()
  const text = "  # Prompt\n\n**Keep this literal**\n"
  h.read.mockResolvedValue({ ok: true, json: { data: {
    id: promptBookmark.messageID, type: "user", text, files: [{ name: "dir/notes.txt" }],
  } } })
  await h.press(promptKey, "view")
  const nodes = h.render()
  expect(nodes.some(n => n.text === text && n.selectable)).toBe(true)
  expect(nodes.some(n => n.text === "notes.txt")).toBe(true)
  expect(nodes.some(n => n.source)).toBe(false)
  await h.press("Copy")
  expect(h.services.System.CopyText).toHaveBeenCalledWith(text)
})

it("refreshes both swatches and text on a same-scheme theme change without changing saved colors", async () => {
  const h = setup()
  await h.press(rowKey, "colors")
  await h.press("bookmark-color-blue")
  const color = () => h.render().find(n => n.text === sample.preview)?.color
  const first = color()
  expect(first).toBe("#81adff")
  h.services.Theme.Resolve.mockReturnValue("#555555ff")
  h.services.Theme.Changed.Fire()
  expect(color()).not.toBe(first)
  await h.press(rowKey, "colors")
  const swatch = h.render().find(n => n.key === "bookmark-color-blue")
  expect(swatch?.children?.[0].children?.[0].fill).toBe(color())
  expect(h.bookmarks.items[0].color).toBe("blue")
})

it("filters by type, keeps counts and excludes other sessions", async () => {
  const h = setup()
  expect(h.render().filter(n => n.label === "Bookmark options")).toHaveLength(2)
  await h.press("filter-prompt")
  const nodes = h.render()
  expect(nodes.some(n => n.text === "All  2")).toBe(true)
  expect(nodes.filter(n => n.label === "Bookmark options")).toHaveLength(1)
  expect(nodes.some(n => n.text === promptBookmark.preview)).toBe(true)
})

it("offers reset only after a rename, preserving the underlying preview", async () => {
  const h = setup()
  h.services.Dialog.PromptAsync.mockResolvedValue("Custom")
  await h.press(rowKey)
  expect(h.item("reset")).toBeUndefined()
  await h.item("rename")!.onPress!()
  expect(h.render().some(n => n.text === "Custom")).toBe(true)
  await h.press(rowKey)
  expect(h.item("reset")?.children).toContainEqual(expect.objectContaining({ icon: "reset" }))
  await h.item("reset")!.onPress!()
  expect(h.render().some(n => n.text === "Custom")).toBe(false)
})

it("draws aligned sort markers and icons for options and cleanup", async () => {
  const h = setup()
  await h.press("bookmarks-options")
  expect(h.opened()?.triggerKey).toBe("bookmarks-options")
  expect(h.services.Layout.Focus).toHaveBeenCalledWith("bookmark-menu-newest")
  expect(h.menu().some(node => node.focusGroup)).toBe(true)
  expect(h.menu().filter(n => n.icon).map(n => n.icon)).toEqual([
    "check", ...Array(3).fill("opencode-response-bookmarks:sort-dot"),
    "bullet-list", "checklist", "trash", "trash", "trash",
  ])
  expect(h.menu().find(n => n.text === "Newest saved")).toBeDefined()
  h.item("oldest")!.onPress!()
  expect(h.opened()).toBeUndefined()
  await h.press("bookmarks-options")
  expect(h.item("oldest")!.children?.find(c => c.icon)?.icon).toBe("check")
  expect(h.item("newest")!.children?.find(c => c.icon)?.icon).toBe("opencode-response-bookmarks:sort-dot")
  h.item("compact")!.onPress!()
  await h.press("bookmarks-options")
  expect(h.item("compact")!.children?.map(c => c.icon).filter(Boolean)).toEqual(["bullet-list", "check"])
})

it("keeps a distinct drop target on every manual row, including the space between tiles", async () => {
  const h = setup()
  h.bookmarks.add({ ...promptBookmark, messageID: "last", partID: "last", savedAt: 1 })
  expect(h.render().some(n => n.onDrop)).toBe(false)
  await h.press("bookmarks-options", "manual")
  const nodes = h.render()
  const targets = nodes.filter(n => n.onDrop)
  expect(targets).toHaveLength(3)
  expect(targets.every(n => n.key)).toBe(true)
  expect(new Set(targets.map(n => n.key)).size).toBe(3)
  expect(nodes.find(n => n.key?.startsWith("bookmarks-list-"))?.gap).toBe(0)
  expect(targets[0].pb).toBeGreaterThan(0)
  const source = nodes.filter(n => n.data)[2]
  targets[0].onDrop!({ kind: "drag", data: source.data, placement: "after" })
  expect(h.render().filter(n => n.onDrop).map(n => n.key)).toEqual([targets[0].key, targets[2].key, targets[1].key])
  await h.press("bookmarks-options", "select")
  expect(h.render().some(n => n.onDrop || n.data)).toBe(false)
})

it("draws icons for bookmark actions and disables moves past the last item", async () => {
  const h = setup()
  await h.press("bookmarks-options", "manual")
  await h.press(rowKey)
  expect(h.menu().filter(n => n.icon).map(n => n.icon)).toEqual([
    "eye", "copy", "opencode-response-bookmarks:pushpin", "pencil-line", "outline-text",
    "arrow-up", "chevron-down", "trash",
  ])
  expect(h.item("down")).toMatchObject({ disabled: true, onPress: undefined })
  h.item("up")!.onPress!()
  await h.press(rowKey)
  expect(h.item("up")?.disabled).toBe(true)
  h.item("pin")!.onPress!()
  await h.press(rowKey)
  expect(h.item("pin")?.label).toBe("Unpin")
  expect(h.item("up")?.disabled).toBe(true)
  expect(h.item("down")?.disabled).toBe(true)
})

it.each([rowKey, promptKey])("expands the selected tile with eight swatches and a conditional reset (%s)", async key => {
  const h = setup()
  await h.press(key, "colors")
  expect(h.opened()).toBeUndefined()
  const nodes = h.render()
  const picker = nodes.find(n => n.key === pickerKey)!
  expect(picker).toMatchObject({ focusGroup: true, focusReturn: key, keys: ["Escape"], pl: 12, pr: 4 })
  expect(picker.children?.map(n => n.key)).toEqual(bookmarkColors.map(color => "bookmark-color-" + color))
  const tile = nodes.find(n => n.children?.[1] === picker)
  const actions = tile?.children?.[0].children?.at(-1)
  expect(actions?.children?.map(n => n.key)).toEqual([key.replace(/-options$/, "-view"), key])
  expect(nodes.find(n => n.scrollToIndex !== undefined)?.scrollToIndex).toBe(key === rowKey ? 1 : 0)
  const swatches = (dark: boolean) => h.render(dark).filter(x => x.fill?.startsWith("#")).map(x => x.fill)
  expect(new Set(swatches(true)).size).toBe(bookmarkColors.length)
  expect(swatches(true)).toContain("#46def1")
  expect(swatches(false)).toContain("#006e7e")
  await h.press("bookmark-color-cyan")
  expect(h.render().some(n => n.key === pickerKey)).toBe(false)
  expect(h.bookmarks.items.filter(b => b.color)).toEqual([{ ...(key === rowKey ? sample : promptBookmark), color: "cyan" }])
  expect(h.scroll).not.toHaveBeenCalled()
  await h.press(key, "colors")
  expect(h.services.Layout.Focus).toHaveBeenLastCalledWith("bookmark-color-cyan")
  const reopened = h.render()
  const cyan = reopened.find(n => n.key === "bookmark-color-cyan")!
  expect(cyan).toMatchObject({ label: "Cyan, selected", focusable: true, clip: 6 })
  expect(cyan.children?.some(n => n.fill === "surface-selected")).toBe(false)
  expect(reopened.find(n => n.key === "bookmark-color-blue")?.children).toContainEqual(
    expect.objectContaining({ fill: "surface-selected", revealOnHover: true }),
  )
  expect(reopened.filter(n => n.icon === "check")).toHaveLength(1)
  await h.press("bookmark-color-reset")
  expect(h.bookmarks.items.some(b => b.color)).toBe(false)
  expect(h.render().some(n => n.key === pickerKey)).toBe(false)
})

it("keeps a single picker and cancels it on Escape, filter change or session switch", async () => {
  const h = setup()
  const pickers = () => h.render().filter(n => n.key === pickerKey)
  await h.press("bookmarks-options", "compact")
  await h.press("bookmarks-options", "manual")
  await h.press(rowKey, "colors")
  const stale = h.render().find(n => n.key === "bookmark-color-red")!
  await h.press(promptKey, "colors")
  stale.onPress!()
  expect(pickers()).toHaveLength(1)
  expect(pickers()[0].focusReturn).toBe(promptKey)
  pickers()[0].onKey!()
  expect(pickers()).toHaveLength(0)
  await h.press(promptKey, "colors")
  await h.press("filter-prompt")
  expect(pickers()).toHaveLength(0)
  await h.press(promptKey, "colors")
  const color = h.render().find(n => n.key === "bookmark-color-blue")!
  h.route.Fire()
  color.onPress!()
  expect(pickers()).toHaveLength(0)
  expect(h.bookmarks.items.some(b => b.color)).toBe(false)
})

it("ignores callbacks from a dismissed menu or a previously routed session", async () => {
  const h = setup()
  await h.press(rowKey)
  const remove = h.item("remove")!.onPress!
  h.services.Popover.Close()
  remove()
  await h.press(rowKey)
  remove()
  expect(h.opened()?.anchorKey).toBe(rowKey)
  const prompt = h.item("rename")!.onPress!
  const color = h.item("colors")!.onPress!
  h.route.Fire()
  expect(h.opened()).toBeUndefined()
  await prompt()
  color()
  expect(h.render().some(n => n.key === pickerKey)).toBe(false)
  expect(h.services.Dialog.PromptAsync).not.toHaveBeenCalled()
  expect(h.bookmarks.items[0]).toEqual(sample)
})

it("requires confirmation for bulk cleanup and restricts it to the active session",async()=>{
  const h=setup()
  h.services.Dialog.ConfirmAsync.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await h.press("bookmarks-options","all")
  expect(h.bookmarks.items).toHaveLength(3)
  await h.press("bookmarks-options","all")
  expect(h.bookmarks.items).toEqual([{...sample,sessionID:"other"}])
  h.events[0].actions[0].run()
  expect(h.bookmarks.items).toHaveLength(3)
})

it("applies a batch color only to selected visible rows",async()=>{
  const h=setup()
  await h.press("filter-response")
  await h.press("bookmarks-options","select")
  await h.press("Select all")
  await h.press("bookmark-colors")
  expect(h.opened()).toBeUndefined()
  expect(h.render().find(n => n.key === pickerKey)?.focusReturn).toBe("bookmark-colors")
  await h.press("bookmark-color-orange")
  expect(h.bookmarks.items.filter(b=>b.color)).toEqual([{...sample,color:"orange"}])
})

it("drops a single selection when another window replaces the same bookmark", async () => {
  const h = setup()
  const key = "bookmark-row-" + sample.partID
  await h.press("bookmarks-options", "select")
  await h.press(key + "-jump")
  expect(h.render().find(n => n.key === key + "-check")?.checked).toBe(true)
  const replacement = { ...sample, savedAt: sample.savedAt + 100 }
  h.store.set({ items: [replacement, promptBookmark] })
  const nodes = h.render()
  expect(nodes.find(n => n.key === key + "-check")?.checked).toBe(false)
  expect(nodes.some(n => n.text === "0")).toBe(true)
  expect(nodes.find(n => n.key === "bookmark-colors")?.disabled).toBe(true)
  expect(nodes.find(n => n.text === "Remove")?.disabled).toBe(true)
  await h.press(key + "-jump")
  expect(h.render().find(n => n.key === key + "-check")?.checked).toBe(true)
})

it("rechecks every save when an already open batch color picker is pressed", async () => {
  const h = setup()
  await h.press("bookmarks-options", "select")
  await h.press("Select all")
  await h.press("bookmark-colors")
  const blue = h.render().find(n => n.key === "bookmark-color-blue")!.onPress!
  const replacement = { ...sample, savedAt: sample.savedAt + 100 }
  h.store.set({ items: [replacement, promptBookmark] })
  blue()
  expect(h.bookmarks.items).toEqual([replacement, { ...promptBookmark, color: "blue" }])
})

it("excludes re-saved bookmarks both before and during removal confirmation", async () => {
  const h = setup()
  await h.press("bookmarks-options", "select")
  await h.press("Select all")
  const replacement = { ...sample, savedAt: sample.savedAt + 100 }
  const freshPrompt = { ...promptBookmark, savedAt: promptBookmark.savedAt + 100 }
  h.store.set({ items: [replacement, promptBookmark] })
  expect(h.render().some(n => n.text === "1")).toBe(true)
  h.services.Dialog.ConfirmAsync.mockImplementation(async ({ title }) => {
    expect(title).toBe("Remove 1 selected bookmark?")
    h.store.set({ items: [replacement, freshPrompt] })
    return true
  })
  await h.press("Remove")
  expect(h.services.Dialog.ConfirmAsync).toHaveBeenCalledOnce()
  expect(h.bookmarks.items).toEqual([replacement, freshPrompt])
  expect(h.events).toHaveLength(0)
})

it("allows resetting a mixed selection without marking a shared color", async () => {
  const h = setup()
  await h.press(rowKey, "colors")
  await h.press("bookmark-color-green")
  await h.press("bookmarks-options", "select")
  await h.press("Select all")
  await h.press("bookmark-colors")
  expect(h.render().some(n => n.icon === "check")).toBe(false)
  await h.press("bookmark-color-reset")
  expect(h.bookmarks.items.some(b => b.color)).toBe(false)
  expect(h.render().some(n => n.key === pickerKey || n.key === "bookmark-colors")).toBe(false)
})

it("cancels a removal when the user changes session during confirmation",async()=>{
  const h=setup()
  h.services.Dialog.ConfirmAsync.mockImplementation(async()=>{h.route.Fire();return true})
  await h.press("bookmarks-options","response")
  expect(h.bookmarks.items).toHaveLength(3)
})

it("offers recovery from the single import command and merges a backup only after confirmation", async () => {
  const h = setup()
  legacyStore(h, [], { code: 2 })
  h.services.Dialog.PromptAsync.mockResolvedValue(JSON.stringify({ version: 1, format: "opencode-response-bookmarks", items: [sample] }))
  h.services.Dialog.ConfirmAsync.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await h.commands.import.run()
  await h.toastAction("Use JSON backup")
  expect(h.bookmarks.items).toHaveLength(3)
  await h.commands.import.run()
  await h.toastAction("Use JSON backup")
  expect(h.bookmarks.items).toContainEqual({ ...sample, server: "local" })
})

it.each([0, 2, 3])("silently hides import for empty, missing or unreadable v1 data (status %i)", async code => {
  const h = setup()
  legacyStore(h, [], { code })
  expect(h.read).not.toHaveBeenCalled()
  await h.press("bookmarks-options")
  expect(h.item("import")).toBeUndefined()
  expect(h.services.Toast.Show).not.toHaveBeenCalled()
  expect(h.services.Toast.Info).not.toHaveBeenCalled()
  expect(h.services.Toast.Error).not.toHaveBeenCalled()
  expect(h.services.Dialog.ConfirmAsync).not.toHaveBeenCalled()
  expect(h.services.Dialog.PromptAsync).not.toHaveBeenCalled()
  expect(Object.keys(h.commands).filter(id => id.startsWith("import"))).toEqual(["import"])
})

it("recognizes an earlier migration despite title edits and keeps the menu hidden after deletion", async () => {
  const h = setup()
  h.bookmarks.add({ ...sample, server: "local", title: "Keep my title" })
  legacyStore(h, [sample, sample])
  await h.panels.bookmarks.onFocus!({} as PanelProps)
  await h.press("bookmarks-options")
  expect(h.item("import")).toBeUndefined()
  expect(h.read).toHaveBeenCalledOnce()
  h.bookmarks.forget("local", sample.sessionID)
  await h.press("bookmarks-options")
  expect(h.item("import")).toBeUndefined()
  legacyStore(h, [sample, promptBookmark])
  h.services.Dialog.ConfirmAsync.mockResolvedValue(false)
  await h.commands.import.run()
  expect(h.services.Dialog.ConfirmAsync).toHaveBeenCalledOnce()
  await h.press("bookmarks-options")
  expect(h.item("import")).toBeUndefined()
  expect(h.read).toHaveBeenCalledTimes(2)
})

it("shows import for missing entries in any session and hides it after a confirmed import", async () => {
  const h = setup()
  h.bookmarks.add({ ...sample, server: "local" })
  legacyStore(h, [sample, { ...promptBookmark, sessionID: "different" }])
  h.services.Dialog.ConfirmAsync.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await h.press("bookmarks-options")
  expect(h.item("import")?.children?.map(c => c.icon)).toContain("download")
  expect(h.services.Dialog.ConfirmAsync).not.toHaveBeenCalled()
  expect(h.bookmarks.items).toHaveLength(4)
  await h.press("bookmarks-options", "import")
  expect(h.bookmarks.items).toHaveLength(4)
  await h.press("bookmarks-options", "import")
  expect(h.read).toHaveBeenCalledWith("GET", "/api/plugin/gui?id=opencode-response-bookmarks",
    null, expect.objectContaining({ server: "local", directory: "/app/data/bookmarks" }))
  expect(h.services.Dialog.PromptAsync).not.toHaveBeenCalled()
  expect(h.opened()).toBeUndefined()
  expect(h.bookmarks.items).toHaveLength(5)
  h.bookmarks.forget("local", "different")
  await h.press("bookmarks-options")
  expect(h.item("import")).toBeUndefined()
})

it("recovers from the menu if the reader fails after a successful background check", async () => {
  const h = setup()
  legacyStore(h, [sample])
  await h.press("bookmarks-options")
  expect(h.item("import")).toBeDefined()
  legacyStore(h, [], { code: 3 })
  h.services.Dialog.PromptAsync.mockResolvedValue(JSON.stringify({version:1,format:"opencode-response-bookmarks",items:[sample]}))
  h.services.Dialog.ConfirmAsync.mockResolvedValue(true)
  await h.press("bookmarks-options", "import")
  await h.toastAction("Use JSON backup")
  h.bookmarks.forget("local", sample.sessionID)
  await h.press("bookmarks-options")
  expect(h.item("import")).toBeUndefined()
  expect(h.read).toHaveBeenCalledTimes(2)
})
