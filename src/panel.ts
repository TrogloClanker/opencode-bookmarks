import { keyOf, selectionOf, type Bookmarks } from "./bookmarks"
import { bookmarkPalette, colorPicker, initialSwatch } from "./colors"
import type { Bookmark, Library } from "./model"
import { registerMenus, type MenuAction } from "./menus"
import { conversation, viewMessageLabel, type Navigation } from "./navigation"
import { defaultView, filters, panelOrder, readView, sortOptions, type View as Preferences } from "./order"

export function registerPanel(ctx: WindowContext, ui: UiLibrary, library: Bookmarks, nav: Navigation) {
  const { Dialog, Store, Sessions, Layout, Theme } = ctx.services
  const menus = registerMenus(ctx, ui)
  const records = Store.Value<Library>("bookmarks", { items: [] })
  const views = Store.SessionValue<Preferences>("view", defaultView)
  const changed = ctx.CreateSignal()
  let colors: { dark: boolean; mobile: boolean; inks: ReturnType<typeof bookmarkPalette> } | undefined
  Theme.Changed.Connect(() => { colors = undefined; changed.Fire() })

  // The drawer reports its content height, initially 600 even in a short
  // window. Read the available space without adding a visible bottom strip.
  let drawerHeight = 280
  ctx.AddSlot({
    at: "window.bottom", id: "bookmark-drawer-size",
    render(_, { height }) {
      if (height && Layout.Narrow()) {
        // Desktop caps the sheet at 75% and reserves 40 pt for its handle and padding.
        const next = Math.max(100, Math.min(460, Math.floor(height * 0.75) - 40))
        if (next !== drawerHeight) { drawerHeight = next; changed.Fire() }
      }
      return null
    },
  })
  let selection: Map<string, number> | undefined
  let picker: { row?: Bookmark } | undefined
  function closePicker() {
    if (!picker) return
    picker = undefined
    changed.Fire()
  }
  function select(next?: Map<string, number>) {
    if (next && !selection) nav.closeReader()
    selection = next
    picker = undefined
    changed.Fire()
  }
  Sessions.RoutedChanged.Connect(() => select())
  // Desktop 2.6.3 can send null as the event payload. Read the updated store.
  records.Changed.Connect(() => {
    const detail = nav.reader()
    if (!detail && !selection && !picker) return
    if (detail && !library.isCurrent(detail.item)) nav.closeReader()
    if (picker?.row && !library.isCurrent(picker.row)) closePicker()
    if (!selection) return
    const session = conversation(ctx)
    if (!session) return select()
    const { filter } = readView(views.Get(session.id))
    if (!library.forSession(session).some(b => filter === "all" || b.kind === filter)) return select()
    for (const [id, savedAt] of selection) {
      if (library.find(id)?.savedAt !== savedAt) selection.delete(id)
    }
    if (!selection.size) closePicker()
  })

  const icon = "opencode-response-bookmarks:bookmark"

  ctx.AddPanel({
    id: "bookmarks", title: "Bookmarks", icon, launcher: false, width: 424,
    mobile: { kind: "drawer", title: "Bookmarks", icon, order: 30 },
    onClose: () => { menus.close(); select(); nav.closeReader() },
    onFocus: closePicker,
    closed: { title: "Bookmarks", icon },
    render(view, props) {
      const current = conversation(ctx)
      if (!current || current.id !== props.sessionId) return null
      const session = current
      const sid = session.id
      const here = nav.active(session)
      const version = changed.Version()
      const mobile = props.placement === "mobile"
      const height = mobile ? drawerHeight : "full"
      const detail = nav.reader()
      const currentItem = detail && library.find(keyOf(detail.item))
      if (detail && currentItem?.savedAt === detail.item.savedAt) {
        const { text, attachments } = detail
        const item = currentItem
        const hasText = !!text.trim()
        return ui.col({ w: "full", h: height, minH: 0, shrink: true, gap: 12, pad: 12 }, [
          ui.row({ w: "full", align: "center", justify: "between", gap: 8, wrap: true }, [
            ui.button({ text: "Back to bookmarks", icon: "reset", size: "small", onPress: nav.closeReader }),
            hasText && ui.button({ text: "Copy", icon: "copy", size: "small", onPress: () => ctx.services.System.CopyText(text) }),
          ]),
          ui.col({ key: "bookmark-original-" + item.partID, grow: 1, minH: 0, scrollY: true, gap: 10 }, [
            !!item.title && ui.text(item.title, { weight: "semibold", wrap: true }),
            hasText && (item.kind === "response"
              ? ui.markdown({ key: "bookmark-markdown", w: "full", source: text, selectable: true })
              : ui.text(text, { color: "text-base", selectable: true, wrap: true, size: 13, lineHeight: 20 })),
            !!attachments.length && ui.text(attachments.length === 1 ? "Attachment" : "Attachments",
              { weight: "medium", color: "text-weak", size: 12 }),
            ...attachments.map(name => ui.text(name, { selectable: true, wrap: true, size: 13 })),
          ]),
        ])
      }
      if (!colors || colors.dark !== view.dark || colors.mobile !== mobile) {
        colors = { dark: view.dark, mobile, inks: bookmarkPalette(Theme, view.dark, mobile) }
      }
      const { inks } = colors
      const revision = [sid, session.serverId, version, views.Version(),
        records.Version(), view.dark, height].join("/")
      return view.Memo("bookmarks-" + sid, revision, () => {
        const pref = readView(views.Get(sid))
        const { filter, compact, sort } = pref
        const manual = sort === "manual"
        const canDrag = manual && !selection
        const rowGap = 3
        const actionHeight = 24
        const rowPadding = compact ? 3 : 6
        const all = library.forSession(session)
        const matches = (kind: Preferences["filter"]) => kind === "all" ? all : all.filter(b => b.kind === kind)
        const rows = panelOrder(matches(filter), sort, session)
        const selected = selection ? rows.filter(b => selection?.get(keyOf(b)) === b.savedAt) : []
        const activePicker = picker
        const target = activePicker?.row
        const colorIndex = target ? rows.findIndex(b => b.partID === target.partID && b.savedAt === target.savedAt) : -1

        function openPicker(row?: Bookmark) {
          const items = row ? [row] : selected
          if (!here() || !items.length) return
          picker = { row }
          changed.Fire()
          Layout.Focus(initialSwatch(items))
        }

        function swatches(items: Bookmark[], trigger: string) {
          return colorPicker(ui, target ? inks.hover : inks.normal, items, trigger, color => {
            if (!here() || !activePicker || activePicker !== picker) return
            library.setColors(items, color)
            select()
          }, () => { if (activePicker === picker) closePicker() })
        }

        const setView = (edit: Partial<Preferences>) => {
          if (!here()) return
          if (edit.sort === "manual") library.startManual(session, sort)
          views.Set(sid, { ...pref, ...edit })
          select()
        }
        const toggle = (item: Bookmark) => {
          if (!selection || !here() || !library.isCurrent(item)) return
          const id = keyOf(item)
          const next = new Map(selection)
          if (next.get(id) === item.savedAt) next.delete(id)
          else next.set(id, item.savedAt)
          select(next)
        }

        async function remove(scope: Preferences["filter"] | "selected") {
          const batch = scope === "selected" ? selected : matches(scope)
          if (!batch.length) return
          const n = batch.length
          const kind = scope === "all" ? "" : scope + " "
          const yes = await Dialog.ConfirmAsync({
            title: "Remove " + n + " " + kind + (n === 1 ? "bookmark?" : "bookmarks?"),
            body: "Only bookmarks in this session will be removed. The original messages stay in your conversation.",
            confirmLabel: "Remove", destructive: true,
          })
          if (!here() || !yes) return
          library.removeAll(session, batch)
          select()
        }

        function options() {
          closePicker()
          menus.open("bookmarks-options", {
            title: "Bookmarks options", width: 270,
            sections: [
              { title: "Sort by", items: sortOptions.map(option => ({
                id: option.sort, title: option.label, checked: sort === option.sort,
                icon: sort === option.sort ? "check" : "opencode-response-bookmarks:sort-dot",
                run: () => setView({ sort: option.sort }),
              })) },
              { title: "Other options", items: [
                { id: "compact", title: "Compact view", icon: "bullet-list", checked: compact,
                  run: () => setView({ compact: !compact }) },
                { id: "select", title: "Select bookmarks", icon: "checklist", enabled: !!rows.length,
                  run: () => select(new Map()) },
              ] },
              { title: "Cleanup", items: [
                { id: "prompt", title: "Remove All Prompt Bookmarks", icon: "trash", danger: true,
                  enabled: !!matches("prompt").length, run: () => remove("prompt") },
                { id: "response", title: "Remove All Response Bookmarks", icon: "trash", danger: true,
                  enabled: !!matches("response").length, run: () => remove("response") },
              ] },
              { items: [{ id: "all", title: "Remove All", icon: "trash", danger: true,
                enabled: !!all.length, run: () => remove("all") }] },
            ],
          }, here)
        }

        function viewMessage(item: Bookmark) {
          if (selection || !here() || !library.isCurrent(item)) return
          closePicker()
          return nav.view(item)
        }

        function rowMenu(item: Bookmark, anchorKey: string) {
          closePicker()
          const id = keyOf(item)
          const valid = () => here() && library.isCurrent(item)
          async function rename() {
            const title = await Dialog.PromptAsync({ title: "Rename bookmark", initial: item.title,
              placeholder: item.preview, confirmLabel: "Save" })
            if (title != null && valid()) library.rename(id, title)
          }
          const items: MenuAction[] = [
            { id: "view", title: viewMessageLabel, icon: "eye", run: () => viewMessage(item) },
            { id: "copy", title: item.kind === "prompt" ? "Copy prompt" : "Copy response", icon: "copy",
              run: () => nav.copy(item) },
            { id: "pin", title: item.pinned ? "Unpin" : "Pin", icon: "opencode-response-bookmarks:pushpin",
              run: () => library.togglePin(id) },
            { id: "rename", title: "Rename", icon: "pencil-line", run: rename },
            { id: "colors", title: "Bookmark color", icon: "outline-text", run: () => openPicker(item) },
          ]
          if (item.title) items.push({ id: "reset", title: "Reset to default title", icon: "reset",
            run: () => library.rename(id, "") })
          const sections = [{ items }]
          if (manual) {
            const peers = rows.filter(row => !!row.pinned === !!item.pinned)
            const idx = peers.findIndex(row => keyOf(row) === id)
            const move = (peer: Bookmark) => library.move(session, filter, id, keyOf(peer))
            sections.push({ items: [
              { id: "up", title: "Move up", icon: "arrow-up", enabled: idx > 0, run: () => move(peers[idx - 1]) },
              { id: "down", title: "Move down", icon: "chevron-down", enabled: idx + 1 < peers.length,
                run: () => move(peers[idx + 1]) },
            ] })
          }
          sections.push({ items: [{ id: "remove", title: "Remove", icon: "trash", danger: true,
            run: () => library.remove(id) }] })
          menus.open(anchorKey, { title: "Bookmark options", width: 204, sections }, valid)
        }

        function renderRow(index: number) {
          const item = rows[index]
          const id = keyOf(item)
          const key = "bookmark-row-" + item.partID
          const checked = selection?.get(id) === item.savedAt
          const title = item.title || item.preview
          const kind = item.kind === "prompt" ? "Prompt" : "Response"
          const surface = index === colorIndex ? inks.hover : checked ? inks.selected : inks.normal
          const color = item.color ? ui.hex(surface[item.color]) : undefined
          const hoverGroupColor = item.color ? ui.hex(inks.hover[item.color]) : undefined
          const group = "bookmarks-" + sid + (item.pinned ? "-pinned" : "-normal")
          const actionKey = key + "-options"
          const press = () => {
            if (selection) return toggle(item)
            closePicker()
            nav.jump(item)
          }
          const content = ui.row({ key, w: "full", align: "center", gap: 7, px: 6, py: rowPadding,
            radius: 6, hoverGroup: !!item.color, hover: index === colorIndex ? undefined : "surface-hover",
            fill: checked ? "surface-selected" : undefined }, [
            canDrag && ui.dragItem({ key: key + "-grip", group, data: id, cursor: "grab", pad: 3 },
              [ui.icon("opencode-response-bookmarks:grip", { color: "icon-weak", size: 15 })]),
            !!selection && ui.checkbox({ key: key + "-check", text: "", checked: !!checked, label: "Select " + title,
              onChange: () => toggle(item) }),
            item.pinned && ui.icon("opencode-response-bookmarks:pushpin", { size: 16, color: "icon-weak" }),
            ui.col({ key: key + "-jump", grow: 1, shrink: true, minW: 0, minH: compact ? actionHeight : 2 * actionHeight,
              justify: "center", gap: 3, role: "button", label: title,
              cursor: "pointer", focusable: true, onPress: press }, [
              ui.text(title, { weight: "medium", size: 13, lineHeight: 19, color: color ?? "text-strong", hoverGroupColor,
                wrap: !compact, noWrap: compact, maxLines: compact ? 1 : 2, truncate: true }),
              !compact && !!item.title && ui.text(item.preview, { color: color ?? "text-base", hoverGroupColor, size: 12, maxLines: 2, wrap: true, truncate: true }),
              !compact && ui.text(kind, { color: color ?? "text-weak", hoverGroupColor, size: 12 }),
            ]),
            !selection && ui.frame({ direction: compact ? "row" : "col", align: "center", gap: compact ? 7 : 0 }, [
              ui.iconButton({ key: key + "-view", icon: "eye", variant: "ghost-muted", size: "small", h: actionHeight,
                label: viewMessageLabel, help: viewMessageLabel, helpSide: "left", onPress: () => viewMessage(item) }),
              ui.iconButton({ key: actionKey, icon: "opencode-response-bookmarks:options", variant: "ghost-muted",
                size: "small", h: actionHeight, label: "Bookmark options", onPress: () => rowMenu(item, actionKey) }),
            ]),
          ])
          const tile = index === colorIndex
            ? ui.col({ w: "full", radius: 8, fill: "surface-hover" }, [content, swatches([item], actionKey)])
            : content
          if (!canDrag) return tile
          // Give each tile a distinct drop target, including the gap below it.
          return ui.dropZone({ key: key + "-drop", group, w: "full", pb: rowGap, onDrop: e => {
            if (e.data && here()) library.move(session, filter, e.data, id, e.placement)
          } }, [tile])
        }

        function selectionBar() {
          const full = rows.length > 0 && selected.length === rows.length
          return ui.row({ align: "center", gap: 3, px: 6, py: 4, wrap: true }, [
            ui.button({ text: full ? "Deselect all" : "Select all", size: "small", variant: "ghost",
              onPress: () => select(full ? new Map() : selectionOf(rows)) }),
            ui.text(String(selected.length), { size: 12, color: "text-weak", grow: 1 }),
            ui.button({ key: "bookmark-colors", text: "Color", size: "small", disabled: !selected.length,
              onPress: () => activePicker ? closePicker() : openPicker() }),
            ui.button({ text: "Remove", variant: "danger", size: "small", disabled: !selected.length, onPress: () => remove("selected") }),
            ui.button({ text: "Done", variant: "ghost", size: "small", onPress: () => select() }),
          ])
        }
        return ui.col({
          w: "full", h: height, shrink: true, minH: 0, onPress: activePicker ? closePicker : undefined,
        }, [
          ui.row({ px: 10, py: 8, gap: 3, align: "center", wrap: true }, [
            ...filters.map(f => ui.button({ key: "filter-" + f.kind, text: f.label + "  " + matches(f.kind).length,
              variant: filter === f.kind ? "neutral" : "ghost-muted", size: "small", pressed: filter === f.kind,
              onPress: () => setView({ filter: f.kind }) })),
            ui.box({ grow: 1 }),
            ui.iconButton({ key: "bookmarks-options", icon: "opencode-response-bookmarks:options", label: "Bookmarks options",
              variant: "ghost-muted", size: "small", onPress: options }),
          ]),
          ui.box({ h: 1, w: "full", fill: "border-weak" }),
          !!selection && selectionBar(),
          !!selection && !!activePicker && !!selected.length && swatches(selected, "bookmark-colors"),
          rows.length ? ui.virtualList({ key: "bookmarks-list-" + sid + filter, count: rows.length, version: revision,
            w: "full", grow: 1, minH: 0, px: 8, py: 6, gap: canDrag ? 0 : rowGap,
            estimatedRowHeight: (compact ? actionHeight : 56) + 2 * rowPadding,
            scrollToIndex: colorIndex >= 0 ? colorIndex : undefined,
            rowKey: i => rows[i].partID, renderRow }) :
            ui.col({ grow: 1, center: true, pad: 18, gap: 9 }, [
              ui.icon("opencode-response-bookmarks:bookmark", { size: 19, color: "icon-weak" }),
              ui.text(all.length ? "No " + filter + " bookmarks" : "No bookmarks yet", { weight: "medium" }),
              ui.text(all.length ? "Choose All to see every bookmark." : "Use a message’s menu to bookmark it here.",
                { color: "text-weak", wrap: true, textAlign: "center", size: 13 }),
            ]),
        ])
      })
    },
  })
}
