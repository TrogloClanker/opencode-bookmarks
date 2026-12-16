import { Command, MenuItem, Panel, type Context, type IconName, type MountedSession, type PanelTab, type UiMenuItem } from "@opencode/plugin/gui"
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup } from "solid-js"
import { keyOf, type Bookmark, type BookmarkKind, type Bookmarks } from "./bookmarks"
import { BookmarkEditor, ColorPicker, SelectionBar } from "./controls"
import { defaultView, filters, panelOrder, sortOptions, type SessionView, type View } from "./order"
import { createReorder } from "./reorder"
import { bookmarkBindings, shortcutBlocked } from "./shortcuts"

const tabID = "bookmarks"
const toggleID = "toggle"
const title = "Bookmarks"

type RemovalScope = View["filter"] | "selected"

function removalDialog(scope: RemovalScope, count: number, filter: View["filter"], visible: number) {
  if (scope === "selected") {
    return {
      title: count === 1 ? "Remove 1 selected bookmark?" : `Remove ${count} selected bookmarks?`,
      description: "Your messages and all other bookmarks will stay unchanged.",
      confirm: "Remove selected",
    }
  }
  const noun = scope === "all" ? "bookmark" : `${scope} bookmark`
  const hidden = scope === "all" ? visible < count : filter !== "all" && filter !== scope
  const unchanged = {
    prompt: "Your messages and response bookmarks will stay unchanged.",
    response: "Your messages and prompt bookmarks will stay unchanged.",
    all: "Your messages and bookmarks in other sessions will stay unchanged.",
  }[scope]
  return {
    title: count === 1 ? `Remove this session’s ${noun}?` : `Remove all ${count} ${noun}s in this session?`,
    description: hidden ? `This includes bookmarks hidden by the current filter. ${unchanged}` : unchanged,
    confirm: count === 1 ? "Remove" : "Remove all",
  }
}

export function registerBookmarksPanel(
  ctx: Context, library: Bookmarks, icons: { bookmark: IconName; pushpin: IconName; sortDot: IconName },
  jump: (item: Bookmark) => void,
  copy: (item: Bookmark) => void, sessionView: SessionView,
) {
  const ui = ctx.ui
  const { bookmark: icon, pushpin } = icons
  const key = `${ctx.id}:${tabID}`
  const open = (session: MountedSession) => ctx.layout.open(key, session, { tab: "select" })
  const tab: PanelTab = {
    id: tabID,
    title,
    label: () => <span class="ocbm-tab"><ui.Icon name={icon} /><span>{title}</span></span>,
  }

  ctx.add(Panel, {
    id: tabID,
    region: "side",
    list: input => input.open.includes(tabID) ? [tab] : [],
    render(input) {
      const store = createMemo(() => sessionView(input.session))
      const view = () => store().value ?? defaultView
      const filter = () => view().filter
      const update = (patch: Partial<View>) => store().update(draft => { Object.assign(draft, patch) })
      const sortItems = () => sortOptions.map(({ sort, label }) => ({
        label,
        icon: view().sort === sort ? "check" as const : icons.sortDot,
        onSelect: () => {
          if (sort === "manual") library.startManual(input.session, view().sort)
          update({ sort })
        },
      }))
      const groups = createMemo(() => {
        const all = panelOrder(library.forSession(input.session), view().sort, input.session)
        const split: Record<BookmarkKind, Bookmark[]> = { prompt: [], response: [] }
        for (const item of all) split[item.kind].push(item)
        return { all, ...split }
      })
      const total = () => groups().all.length
      const visible = () => groups()[filter()]
      const [editing, setEditing] = createSignal<{ id: string; field: "name" | "color" }>()
      const cancel = () => setEditing(undefined)
      const [selection, setSelection] = createSignal<ReadonlySet<string>>()
      const selecting = createMemo(() => !!selection())
      const selected = createMemo(() => {
        const keys = selection()
        return keys ? visible().filter(row => keys.has(keyOf(row))) : []
      })
      const toggle = (id: string) => {
        const next = new Set(selection())
        if (!next.delete(id)) next.add(id)
        setSelection(next)
      }
      const manual = () => view().sort === "manual" && !selecting()
      const move = (from: string, to: string) => {
        if (manual()) library.move(input.session, filter(), from, to)
      }
      const drag = createReorder(visible, move)
      const clearTransient = () => {
        setSelection(undefined)
        cancel()
        drag.cancel()
      }
      // A mounted panel may be reused across sessions and can be hidden without unmounting.
      createEffect(on([() => input.session.visit, filter, () => ctx.layout.state(key, input.session)],
        clearTransient, { defer: true }))
      createEffect(on(() => view().sort, drag.cancel, { defer: true }))
      createEffect(() => {
        const edit = editing()
        if (edit && !visible().some(item => keyOf(item) === edit.id)) cancel()
        const keys = selection()
        if (!keys) return
        if (!visible().length) setSelection(undefined)
        else if (keys.size !== selected().length) setSelection(new Set(selected().map(keyOf)))
      })
      createEffect(() => {
        if (!selecting()) return
        const escape = (event: KeyboardEvent) => {
          if (event.key !== "Escape" || event.defaultPrevented || ctx.dialogs.active()) return
          if ((event.target as Element)?.closest?.('.ocbm-colors, [role="menu"]')) return
          event.preventDefault()
          setSelection(undefined)
        }
        document.addEventListener("keydown", escape)
        onCleanup(() => document.removeEventListener("keydown", escape))
      })

      const remove = async (scope: RemovalScope) => {
        const session = input.session
        // Freeze the intended saves before the dialog yields to session or store updates.
        const items = scope === "selected" ? selected() : groups()[scope]
        if (!items.length) return
        const targets = items.map(item => ({ ...item }))
        const confirmed = await ctx.dialogs.confirm({
          ...removalDialog(scope, targets.length, filter(), visible().length),
          danger: true,
        })
        if (!confirmed || ctx.sessions.current()?.visit !== session.visit) return
        library.removeAll(session, targets)
        if (scope === "selected") clearTransient()
      }
      const rowItems = (item: Bookmark, index: number) => {
        const id = keyOf(item)
        const items: UiMenuItem[] = [
          { label: item.kind === "prompt" ? "Copy prompt" : "Copy response", icon: "copy", onSelect: () => copy({ ...item }) },
          { label: item.pinned ? "Unpin" : "Pin", icon: pushpin, onSelect: () => library.togglePin(id) },
          { label: "Rename", icon: "pencil-line", onSelect: () => setEditing({ id, field: "name" }) },
          { label: "Bookmark color", icon: "outline-text", onSelect: () => setEditing({ id, field: "color" }) },
        ]
        if (item.title) items.push({ label: "Reset to default title", icon: "reset", onSelect: () => library.rename(id, "") })
        if (manual()) {
          for (const step of [-1, 1]) {
            const peer = drag.neighbor(index, step)
            items.push({
              label: step < 0 ? "Move up" : "Move down",
              icon: step < 0 ? "arrow-up" : "chevron-down",
              disabled: !peer,
              onSelect: () => { if (peer) move(id, peer) },
            })
          }
        }
        items.push({ label: "Remove", icon: "trash", onSelect: () => library.remove(id) })
        return items
      }

      return (
        <section class="ocbm-panel" data-compact={view().compact ? "" : undefined} aria-label="Session bookmarks">
          <Show when={total()} fallback={
            <div class="ocbm-empty">
              <ui.Icon name={icon} />
              <strong>No bookmarks yet</strong>
              <span>Hover over a prompt or response in this session and click the bookmark icon.</span>
            </div>
          }>
            <div class="ocbm-toolbar">
              <div class="ocbm-filters" role="group"
                aria-label={total() === 1 ? "1 bookmark in this session" : `${total()} bookmarks in this session`}>
                <For each={filters}>{option => (
                  <button type="button" aria-pressed={filter() === option.kind} onClick={() => update({ filter: option.kind })}>
                    {option.label}<span>{groups()[option.kind].length}</span>
                  </button>
                )}</For>
              </div>
              <Show when={!selecting()}>
                <ui.Menu label="Session bookmark options" items={[
                  { type: "group", label: "Sort by", items: sortItems() },
                  { type: "separator" },
                  { type: "group", label: "Other options", items: [
                    { label: "Compact view", icon: view().compact ? "check" : "bullet-list",
                      onSelect: () => update({ compact: !view().compact }) },
                    { label: "Select bookmarks", icon: "checklist", disabled: !visible().length, onSelect: () => {
                      cancel()
                      drag.cancel()
                      setSelection(new Set<string>())
                    } },
                  ] },
                  { type: "separator" },
                  { type: "group", label: "Cleanup", items: [
                    { label: "Remove All Prompt Bookmarks", icon: "trash",
                      disabled: !groups().prompt.length, onSelect: () => remove("prompt") },
                    { label: "Remove All Response Bookmarks", icon: "trash",
                      disabled: !groups().response.length, onSelect: () => remove("response") },
                    { label: "Remove All", icon: "trash", onSelect: () => remove("all") },
                  ] },
                ]} />
              </Show>
            </div>
            <Show when={selecting()}>
              <SelectionBar ctx={ctx} selected={selected()} total={visible().length}
                chooseAll={() => setSelection(new Set(selected().length === visible().length ? [] : visible().map(keyOf)))}
                changeColor={color => {
                  library.setColors(new Set(selected().map(keyOf)), color)
                  clearTransient()
                }}
                remove={() => remove("selected")} cancel={clearTransient} />
            </Show>
            <Show when={visible().length} fallback={
              <div class="ocbm-empty">
                <ui.Icon name={icon} />
                <strong>{filter() === "prompt" ? "No saved prompts" : "No saved responses"}</strong>
              </div>
            }>
              <ul class="ocbm-list" aria-label="Bookmarks">
                <For each={visible()}>{(item, index) => {
                  const id = () => keyOf(item)
                  const field = () => editing()?.id === id() ? editing()?.field : undefined
                  const checked = () => selection()?.has(id())
                  const name = () => item.title || item.preview
                  const kind = () => item.kind === "prompt" ? "Prompt" : "Response"
                  const canDrag = () => manual() && !!(drag.neighbor(index(), -1) || drag.neighbor(index(), 1))
                  return (
                    <li class="ocbm-row" data-checked={checked() ? "" : undefined}
                      data-dragging={drag.dragging() === id() ? "" : undefined}
                      data-drop={drag.drop()?.key === id() ? drag.drop()?.side : undefined}
                      onDragOver={event => drag.over(event, index())}
                      onDrop={event => drag.finish(event, id())}>
                      <Show when={field() === "name"} fallback={
                        <>
                          <div class="ocbm-entry">
                            <Show when={canDrag()}>
                              <span class="ocbm-handle" draggable={true} title="Drag to reorder"
                                onDragStart={event => drag.start(event, index())} onDragEnd={drag.cancel}>
                                <ui.Icon name="handle" />
                              </span>
                            </Show>
                            <Show when={selecting()}>
                              <input class="ocbm-select" type="checkbox" checked={checked()}
                                aria-label={`Select ${kind().toLowerCase()}: ${name()}`} onChange={() => toggle(id())} />
                            </Show>
                            <Show when={item.pinned}>
                              <span class="ocbm-pin" title="Pinned"><ui.Icon name={pushpin} size="normal" /></span>
                            </Show>
                            <button type="button" class="ocbm-open" data-ocbm-color={item.color}
                              aria-label={`${item.pinned ? "Pinned " : ""}${kind()}: ${item.title ? item.title + " — " : ""}${item.preview}`}
                              aria-pressed={checked()} title={view().compact ? name() : undefined}
                              onClick={() => selecting() ? toggle(id()) : jump({ ...item })}>
                              <span class="ocbm-title">{name()}</span>
                              <Show when={item.title && !view().compact}><span class="ocbm-preview">{item.preview}</span></Show>
                              <Show when={filter() === "all"}><span class="ocbm-kind">{kind()}</span></Show>
                            </button>
                          </div>
                          <Show when={!selecting()}>
                            <ui.Menu label="Bookmark options" items={rowItems(item, index())} />
                          </Show>
                          <Show when={field() === "color"}>
                            <ColorPicker ctx={ctx} selected={item.color} cancel={cancel} choose={color => {
                              library.setColor(id(), color)
                              cancel()
                            }} />
                          </Show>
                        </>
                      }>
                        <BookmarkEditor ctx={ctx} item={item} cancel={cancel} save={name => {
                          library.rename(id(), name)
                          cancel()
                        }} />
                      </Show>
                    </li>
                  )
                }}</For>
              </ul>
            </Show>
          </Show>
        </section>
      )
    },
  })

  const shortcutSession = () => ctx.layout.narrow() ? undefined : ctx.sessions.current()
  ctx.add(Command, {
    id: toggleID,
    title: "Toggle Bookmarks",
    group: "View",
    section: "session",
    bind: bookmarkBindings(ctx).toggle,
    editable: true,
    get enabled() {
      return !!shortcutSession()
    },
    run() {
      const session = shortcutSession()
      if (!session || shortcutBlocked(ctx)) return false
      // Hiding preserves the tab strip. A selected tab in a hidden pane is
      // "active", so the next press must open it again.
      if (ctx.layout.state(key, session) === "visible") ctx.layout.hide(key, session)
      else open(session)
    },
  })

  // The same non-primary item feeds the empty panel and the tab strip's + menu.
  ctx.add(MenuItem, {
    id: "open-bookmarks",
    menu: "session.panel",
    title,
    icon,
    keybind: `${ctx.id}.${toggleID}`,
    order: 100,
    get opened() {
      const session = ctx.sessions.current()
      return !!session && ctx.layout.state(key, session) !== "closed"
    },
    run() {
      const session = ctx.sessions.current()
      if (session) open(session)
    },
  })
}
