export type MenuAction = {
  id: string
  title: string
  icon: string
  visible?: () => boolean
  enabled?: boolean
  danger?: boolean
  checked?: boolean
  run: () => void
}

interface BookmarkMenu {
  title: string
  width: number
  sections: { title?: string; items: MenuAction[] }[]
}

// Desktop 2.6 drops MenuEntry.icon when building Menu.OpenAsync. Popovers let the
// plugin draw the same icons as the rest of the app while the host places and dismisses the menu.
export function registerMenus(ctx: WindowContext, ui: UiLibrary) {
  const { Popover, Layout } = ctx.services
  const root = "bookmark-menu"
  let serial = 0
  let active: { serial: number; menu: BookmarkMenu; valid: () => boolean } | undefined

  function close() {
    active = undefined
    if (Popover.IsOpen(root)) Popover.Close()
  }

  function open(anchorKey: string, menu: BookmarkMenu, valid: () => boolean) {
    if (!valid()) return
    active = { serial: ++serial, menu, valid }
    Popover.Open({ id: root, anchorKey, triggerKey: anchorKey, align: "end", data: { serial } })
    // The host focuses the outer popover. Move into the list so arrow keys work immediately.
    Layout.Focus("bookmark-menu-" + menu.sections[0].items[0].id)
  }

  function render(_view: View, props: PopoverProps) {
    const request = active
    if (!request || request.serial !== props.data?.serial) return null
    const menu = request.menu
    const children: UiNode[] = []
    menu.sections.forEach((section, i) => {
      if (i) children.push(ui.box({ w: "full", h: 1, my: 2, fill: "border-weak" }))
      if (section.title) children.push(ui.text(section.title, {
        role: "heading", size: 11, weight: "medium", color: "text-faint", lineHeight: 16, px: 12, py: 4,
      }))
      section.items.forEach(item => {
        if (item.visible && !item.visible()) return
        const key = "bookmark-menu-" + item.id
        const hover = (event: UiEvent) => {
          if (event.entered && request === active && Popover.IsOpen(root)) Layout.Focus(key)
        }
        const enabled = item.enabled !== false
        const ink = item.danger ? "status-danger" : "icon-weak"
        children.push(ui.row({
          key, role: "button", label: item.title + (item.checked ? ", selected" : ""),
          w: "full", h: 28, px: 12, gap: 8, radius: 4, align: "center",
          focusable: enabled, disabled: !enabled, opacity: enabled ? 1 : 0.45,
          hoverGroup: enabled, onHover: enabled ? hover : undefined, press: enabled ? "surface-press" : undefined,
          hoverTransition: "instant",
          onPress: enabled ? () => {
            if (request !== active || !Popover.IsOpen(root)) return
            close()
            if (request.valid()) return item.run()
          } : undefined,
        }, [
          enabled && ui.box({
            pin: { left: 0, right: 0, top: 0, bottom: 0 }, radius: 4, fill: "surface-hover", revealOnHover: true,
          }),
          ui.icon(item.icon, { size: 16, color: ink }),
          ui.text(item.title, { size: 13, lineHeight: 16, noWrap: true, grow: 1,
            color: item.danger ? "status-danger" : "text-chrome" }),
          item.checked && item.icon !== "check" && ui.icon("check", { size: 16, color: "icon-base" }),
        ]))
      })
    })
    return ui.frame({
      key: root, role: "list", label: menu.title, focusGroup: true,
      w: menu.width, pad: 2, radius: 6, fill: "surface-1", shadow: "floating",
    }, children)
  }
  ctx.AddPopover({ id: root, render })
  ctx.services.Sessions.RoutedChanged.Connect(close)
  return { open, close }
}
