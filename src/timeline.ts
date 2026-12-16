import type { Context, MountedSession } from "@opencode/plugin/gui"
import { inSession, type Bookmark, type BookmarkKind, type Bookmarks } from "./bookmarks"
import { loadTurn, type Turn } from "./history"
import { bookmarkFromMessage, matchesSource } from "./messages"
import { attachPromptAction } from "./prompt-menu"
import bookmarkIcon from "./bookmark.svg?raw"

// Desktop 2.5.1 conversation markup.
const footerSelector = '[data-slot="text-part-copy-wrapper"]'
const partSelector = '[data-component="text-part"][data-timeline-part-id]'
const promptSelector = '[data-component="user-message"]'
const promptMenu = '[data-slot="user-message-menu"]'
const promptFooter = '[data-slot="user-message-copy-wrapper"]'
const promptBody = '[data-slot="user-message-body"]'
const promptAttachments = '[data-slot="user-message-attachments"]'
const hosts = [footerSelector, promptSelector].join(",")
const controlNodes = [hosts, promptFooter, promptBody, promptAttachments, ".ocbm-bookmark"].join(",")
const scrollSelector = '[data-slot="session-timeline-scroll"]'
const rowSelector = '[data-message-id]'

function promptIdentity(prompt: Element) {
  if (prompt.matches("[data-pending], [data-goal]")) return
  const row = prompt.closest<HTMLElement>(rowSelector)
  const id = row?.dataset.messageId
  if (!id || row.dataset.timelineRow !== "UserMessage") return
  const text = prompt.getAttribute("data-timeline-part-id")
  // Attachment-only prompts have no text part. During row recycling the two
  // attributes can briefly belong to different prompts.
  if (text && text !== `${id}:text:0`) return
  return id
}

export function identify(host: Element) {
  if (host.matches(promptSelector)) {
    const id = promptIdentity(host)
    if (!id) return
    // Bookmark the whole prompt. Reply keys always include a text ordinal.
    return { kind: "prompt" as const, partID: id, messageID: id }
  }
  const partID = host.closest<HTMLElement>(partSelector)?.dataset.timelinePartId
  // The text part stays stable even when loading more history changes the row ID.
  const match = partID?.match(/^(msg_[\w-]+):text:(\d+)$/)
  if (!partID || !match || !host.closest(rowSelector)) return
  return { kind: "response" as const, partID, messageID: match[1], ordinal: Number(match[2]) }
}

export function readBookmark(session: MountedSession, host: Element): Bookmark | undefined {
  const target = identify(host)
  if (!target) return
  const message = session.server.data.session.message.get(session.id, target.messageID)
  if (!matchesSource(message, target)) return
  return bookmarkFromMessage(session, message, target.ordinal)
}

function createControl(kind: BookmarkKind) {
  const button = document.createElement("button")
  button.type = "button"
  button.className = "ocbm-bookmark"
  button.setAttribute(`data-${kind}-bookmark`, "")
  button.dataset.component = "icon-button-v2"
  button.dataset.size = "small"
  button.dataset.variant = "ghost-muted"
  button.innerHTML = bookmarkIcon.trim()
  const svg = button.querySelector("svg")!
  svg.setAttribute("data-slot", "icon-svg")
  svg.setAttribute("aria-hidden", "true")
  button.onmousedown = e => e.preventDefault()
  return button
}

function paint(button: HTMLButtonElement, kind: BookmarkKind, saved: boolean) {
  if (button.getAttribute("aria-pressed") === String(saved)) return
  const label = saved ? "Remove bookmark" : `Bookmark ${kind}`
  button.setAttribute("aria-label", label)
  button.setAttribute("aria-pressed", String(saved))
  button.title = label
  button.querySelector("svg")!.setAttribute("fill", saved ? "currentColor" : "none")
}

function placeControl(host: Element, button: HTMLButtonElement) {
  if (host.matches(footerSelector)) {
    const copy = host.firstElementChild
    if (!copy || copy === button) return false
    if (copy.nextElementSibling !== button) copy.after(button)
    return true
  }
  // Desktop hides the footer of consecutive prompts and omits it for
  // attachments without text. In those cases use the edge of the bubble.
  const footer = host.hasAttribute("data-run-meta-hidden") ? null : host.querySelector(promptFooter)
  const slot = footer ?? host.querySelector(promptBody) ?? host.querySelector(promptAttachments)
  if (!slot) return false
  if (slot.lastElementChild !== button) slot.append(button)
  return true
}

export function bindTimeline(root: Element, session: MountedSession, library: Bookmarks, onMissing?: () => void) {
  const buttons = new Map<Element, HTMLButtonElement>()
  let action: ReturnType<typeof attachPromptAction>
  let queued = 0

  function syncMenu() {
    // The dropdown is portaled outside the timeline. Match both sides of
    // the ARIA relationship so another menu cannot acquire this action.
    const trigger = root.querySelector<HTMLElement>(promptMenu + ' [aria-expanded="true"][aria-controls]')
    const menu = trigger && document.getElementById(trigger.getAttribute("aria-controls")!)
    if (action && action.menu === menu && action.trigger === trigger) return action.update()
    action?.dispose()
    action = undefined
    if (!trigger || !menu?.matches('[role="menu"][data-component="menu-v2-content"]') ||
      menu.getAttribute("aria-labelledby") !== trigger.id) return
    const host = trigger.closest(promptSelector)
    const button = host && buttons.get(host)
    const id = host && promptIdentity(host)
    if (!host || !button || !id) return
    action = attachPromptAction(menu, trigger, button, () =>
      root.contains(host) && host.contains(trigger) && host.contains(button) && buttons.get(host) === button &&
      promptIdentity(host) === id && trigger.getAttribute("aria-expanded") === "true" &&
      trigger.getAttribute("aria-controls") === menu.id && menu.getAttribute("aria-labelledby") === trigger.id)
    action?.update()
  }

  function update() {
    const saved = new Set(library.forSession(session).map(item => item.partID))
    for (const [host, button] of buttons) {
      const target = identify(host)
      if (!root.contains(host) || !host.contains(button) || !target) {
        button.remove()
        buttons.delete(host)
      } else {
        paint(button, target.kind, saved.has(target.partID))
      }
    }
    syncMenu()
  }

  function scan() {
    queued = 0
    for (const host of root.querySelectorAll(hosts)) {
      const existing = buttons.get(host)
      if (existing) {
        if (!placeControl(host, existing)) existing.remove()
        continue
      }
      const target = identify(host)
      if (!target || host.querySelector(".ocbm-bookmark")) continue
      const button = createControl(target.kind)
      if (!placeControl(host, button)) continue
      button.onclick = event => {
        event.stopPropagation()
        const item = readBookmark(session, host)
        if (!item) return onMissing?.()
        library.toggle(item)
      }
      buttons.set(host, button)
    }
    update()
  }

  const observer = new MutationObserver(changes => {
    if (queued) return
    // Do not re-scan for every streamed token. Rows can also be recycled.
    const affectsControls = (node: Node) => node instanceof Element &&
      (node.matches(controlNodes) || node.querySelector(controlNodes))
    if (changes.some(change => change.type === "attributes"
      ? !change.attributeName?.startsWith("aria-") || (change.target as Element).closest(promptMenu)
      : Array.from(change.addedNodes).some(affectsControls) || Array.from(change.removedNodes).some(affectsControls))) {
      queued = requestAnimationFrame(scan)
    }
  })
  observer.observe(root, { subtree: true, childList: true, attributes: true,
    attributeFilter: ["data-timeline-part-id", "data-message-id", "data-timeline-row", "data-pending", "data-run-meta-hidden",
      "aria-controls", "aria-expanded"] })
  scan()
  return {
    update,
    hovered(current: MountedSession) {
      if (current.visit !== session.visit) return
      for (const [host, button] of buttons) {
        const message = host.closest(`${promptSelector}, ${partSelector}`)
        if (message?.matches(":hover") && root.contains(host) && host.contains(button)) {
          return readBookmark(session, host)
        }
      }
    },
    dispose() {
      observer.disconnect()
      cancelAnimationFrame(queued)
      action?.dispose()
      for (const button of buttons.values()) button.remove()
      buttons.clear()
    },
  }
}

export function conversationRoot(header: HTMLElement) {
  return header.closest('[data-slot="session-chat-panel"]') ?? header.parentElement?.closest("main") ?? document.body
}

// Desktop uses a memory router. A same-session link lets its own virtualizer
// reveal a prompt. Block browser navigation if that router stops handling it.
function followPrompt(path: string, promptID?: string) {
  const link = document.createElement("a")
  link.hidden = true
  link.href = path + (promptID ? "#message-" + encodeURIComponent(promptID) : "")
  link.setAttribute("replace", "")
  link.setAttribute("noscroll", "")
  const preventNavigation = (event: MouseEvent) => {
    if (event.target === link) event.preventDefault()
  }
  window.addEventListener("click", preventNavigation)
  document.body.append(link)
  try {
    link.click()
  } finally {
    link.remove()
    window.removeEventListener("click", preventNavigation)
  }
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

function visible(element: HTMLElement) {
  return element.getClientRects().length > 0 && element.checkVisibility({ visibilityProperty: true })
}

function viewportFor(element: HTMLElement) {
  return element.closest<HTMLElement>(scrollSelector)?.querySelector<HTMLElement>(".scroll-view__viewport")
}

function matchesTarget(element: HTMLElement, item: Bookmark) {
  return item.kind === "prompt"
    ? promptIdentity(element) === item.messageID
    : element.dataset.timelinePartId === item.partID
}

async function alignMessage(element: HTMLElement, item: Bookmark, active: () => void) {
  const viewport = viewportFor(element)
  if (!viewport) return false
  const move = () => viewport.scrollBy({
    top: element.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 84,
    behavior: "instant",
  })
  move()
  await delay(100)
  active()
  if (!element.isConnected || !visible(element) || !matchesTarget(element, item)) return false
  move()
  const box = element.getBoundingClientRect()
  const area = viewport.getBoundingClientRect()
  if (box.top >= area.bottom || box.bottom <= area.top) return false
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const highlight = item.kind === "prompt"
      ? element.querySelector<HTMLElement>('[data-slot="user-message-text"]') ?? element : element
    highlight.animate([{ backgroundColor: "var(--surface-base-hover, rgba(128,128,128,.15))" },
      { backgroundColor: "transparent" }], { duration: 1100 })
  }
  return true
}

async function seek(
  path: string, item: Bookmark, turn: Turn, backwards: boolean, active: () => void,
) {
  // Clear a previous selection so selecting the same bookmark twice works.
  followPrompt(path)
  await delay(70)
  active()
  const anchor = backwards ? turn.nextID : turn.promptID
  if (anchor) followPrompt(path, anchor)
  await delay(180)

  const selector = item.kind === "prompt" ? promptSelector : partSelector
  // The virtualizer only mounts a window of rows. Enter a long turn at the
  // nearer prompt and walk toward the answer while new rows are appearing.
  let lastOffset: number | undefined
  let stalledAt = Date.now()
  const deadline = stalledAt + 30000
  while (Date.now() < deadline && Date.now() - stalledAt < 3000) {
    active()
    const target = Array.from(document.querySelectorAll<HTMLElement>(`${scrollSelector} ${selector}`)).find(element =>
      matchesTarget(element, item) && visible(element))
    if (target) {
      if (await alignMessage(target, item, active)) return true
      await delay(60)
      continue
    }
    if (item.kind === "prompt") {
      // The requested prompt itself is the anchor. Never walk past it to a reply.
      await delay(60)
      continue
    }
    const rows = Array.from(document.querySelectorAll<HTMLElement>(rowSelector))
      .filter(el => (el.dataset.messageId === turn.promptID || el.dataset.messageId === anchor) && visible(el))
    const row = backwards ? rows[0] : rows.at(-1)
    const viewport = row && viewportFor(row)
    if (row && viewport) {
      const area = viewport.getBoundingClientRect()
      const box = row.getBoundingClientRect()
      if (lastOffset !== viewport.scrollTop) {
        lastOffset = viewport.scrollTop
        stalledAt = Date.now()
      }
      if (backwards ? box.top < area.top || row.dataset.messageId === anchor : box.bottom > area.bottom) {
        viewport.scrollBy({ top: viewport.clientHeight * (backwards ? -0.65 : 0.65), behavior: "instant" })
      }
    }
    await delay(60)
  }
  return false
}

export async function reveal(ctx: Context, item: Bookmark, signal: AbortSignal) {
  signal.throwIfAborted()
  const session = ctx.sessions.current()
  if (!session || !inSession(item, session)) throw new DOMException("Session changed", "AbortError")
  const active = () => {
    signal.throwIfAborted()
    const now = ctx.sessions.current()
    if (!now || now.visit !== session.visit || !inSession(item, now)) throw new DOMException("Session changed", "AbortError")
  }
  const openingDeadline = Date.now() + 30000
  while (ctx.router.routing() || !session.server.data.session.get(session.id)) {
    active()
    if (Date.now() > openingDeadline) throw new Error("OpenCode did not finish opening the session.")
    await delay(50)
  }

  const { sessionID, messageID } = item
  const turn = await loadTurn(session.server.data.session.message, sessionID, messageID, signal, active, item.kind)
  active()
  const path = ctx.router.path()
  if (!path.split("?")[0].endsWith("/session/" + sessionID)) throw new Error("The session is still opening.")
  if (await seek(path, item, turn, turn.fromEnd, active)) return
  active()
  if (turn.promptID && turn.nextID && await seek(path, item, turn, !turn.fromEnd, active)) return
  throw new Error(`OpenCode could not show the exact ${item.kind}.`)
}
