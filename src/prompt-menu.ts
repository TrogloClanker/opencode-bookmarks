const menuItem = ':scope > [role="menuitem"]'

// Desktop's keyboard collection only knows about its own items. Intercept
// only moves into or out of our row and leave the other keys to Desktop.
function navigate(menu: HTMLElement, item: HTMLElement, event: KeyboardEvent) {
  const { key, target } = event
  if (event.altKey || event.ctrlKey || event.metaKey) return
  if (target === item && (key === "Enter" || key === " ")) {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) item.click()
    return
  }
  if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return
  const items = Array.from(menu.querySelectorAll<HTMLElement>(menuItem + ':not([data-disabled], [aria-disabled="true"])'))
  const index = items.indexOf(target as HTMLElement)
  let next: HTMLElement | undefined
  if (key === "Home") next = items[0]
  if (key === "End") next = items.at(-1)
  if (key === "ArrowDown") next = items[index + 1] ?? items[0]
  if (key === "ArrowUp") next = items.at(index > 0 ? index - 1 : -1)
  if (!next || (next !== item && target !== item)) return
  event.preventDefault()
  event.stopPropagation()
  next.focus({ preventScroll: true })
}

export function attachPromptAction(menu: HTMLElement, trigger: HTMLElement, button: HTMLButtonElement, valid: () => boolean) {
  const copy = menu.querySelector(menuItem)
  if (!copy || menu.querySelector(".ocbm-prompt-action")) return
  const item = document.createElement("div")
  item.className = "ocbm-prompt-action"
  item.dataset.component = "menu-v2-item"
  item.dataset.appearance = menu.dataset.appearance ?? "compact"
  item.setAttribute("role", "menuitem")
  item.tabIndex = -1
  const content = document.createElement("span")
  content.dataset.slot = "menu-v2-item-content"
  const icon = button.querySelector("svg")!.cloneNode(true) as SVGSVGElement
  const label = document.createTextNode("")
  content.append(icon, label)
  item.append(content)
  copy.after(item)

  const onKey = (event: KeyboardEvent) => navigate(menu, item, event)
  menu.addEventListener("keydown", onKey, true)
  item.onpointermove = event => {
    if (event.pointerType === "mouse" && item !== document.activeElement) item.focus({ preventScroll: true })
  }
  item.onpointerleave = () => {
    if (item === document.activeElement) menu.focus({ preventScroll: true })
  }
  item.onclick = event => {
    event.stopPropagation()
    if (!item.isConnected || !valid()) return
    // The host toggles on pointerdown. Let it dismiss the menu and restore focus.
    trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 0 }))
    button.click()
  }

  function dispose() {
    menu.removeEventListener("keydown", onKey, true)
    item.remove()
  }
  return {
    menu, trigger, dispose,
    update() {
      if (!valid()) return dispose()
      const saved = button.ariaPressed === "true"
      label.data = saved ? "Remove bookmark" : "Bookmark"
      icon.setAttribute("fill", saved ? "currentColor" : "none")
    },
  }
}
