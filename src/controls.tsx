import type { Context } from "@opencode/plugin/gui"
import { For, Show, createSignal, onCleanup, onMount } from "solid-js"
import { bookmarkColors, type Bookmark, type BookmarkColor } from "./bookmarks"

// Wait for Desktop's menu to restore focus to its trigger first.
function focusAfterMount(focus: () => void) {
  onMount(() => {
    const frame = requestAnimationFrame(focus)
    onCleanup(() => cancelAnimationFrame(frame))
  })
}

export function ColorPicker(props: {
  ctx: Context
  selected?: BookmarkColor
  allowReset?: boolean
  choose: (color: BookmarkColor | undefined) => void
  cancel: () => void
}) {
  const ui = props.ctx.ui
  let picker!: HTMLDivElement
  focusAfterMount(() => {
    if (!picker.isConnected) return
    picker.scrollIntoView?.({ block: "nearest" })
    const selected = picker.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? picker.querySelector("button")
    selected?.focus({ preventScroll: true })
  })
  return (
    <div ref={picker} class="ocbm-colors" role="group" aria-label="Bookmark color"
      onFocusOut={event => {
        if (!(event.relatedTarget instanceof Node) || !picker.contains(event.relatedTarget)) props.cancel()
      }}
      onKeyDown={event => {
        if (event.key !== "Escape") return
        event.stopPropagation()
        picker.parentElement?.querySelector<HTMLButtonElement>(".ocbm-open")?.focus({ preventScroll: true })
        props.cancel()
      }}>
      <For each={bookmarkColors}>{color => {
        const label = color[0].toUpperCase() + color.slice(1)
        return (
          <button type="button" class="ocbm-swatch" data-ocbm-color={color}
            title={label} aria-label={label} aria-pressed={props.selected === color}
            onClick={() => props.choose(color)}>
            <span><Show when={props.selected === color}><ui.Icon name="check-small" /></Show></span>
          </button>
        )
      }}</For>
      <Show when={props.selected || props.allowReset}>
        <button type="button" title="Reset bookmark color" aria-label="Reset bookmark color"
          onClick={() => props.choose(undefined)}>
          <ui.Icon name="reset" />
        </button>
      </Show>
    </div>
  )
}

export function BookmarkEditor(props: {
  ctx: Context
  item: Bookmark
  save: (name: string) => void
  cancel: () => void
}) {
  const ui = props.ctx.ui
  const [name, setName] = createSignal(props.item.title)
  let editor!: HTMLDivElement
  focusAfterMount(() => {
    const input = editor.querySelector("input")
    if (input?.isConnected) {
      input.focus()
      input.select()
    }
  })
  return (
    <div ref={editor} class="ocbm-editor" onKeyDown={event => {
      if (event.key === "Escape" && !event.isComposing) {
        event.stopPropagation()
        props.cancel()
      }
    }}>
      <ui.TextInput class="ocbm-name" label="Rename bookmark" value={name()} onInput={setName}
        placeholder={props.item.preview} onSubmit={props.save} />
      <div class="ocbm-editor-actions">
        <ui.Button variant="ghost" size="small" onClick={props.cancel}>Cancel</ui.Button>
        <ui.Button variant="contrast" size="small" onClick={() => props.save(name())}>Save</ui.Button>
      </div>
    </div>
  )
}

export function SelectionBar(props: {
  ctx: Context
  selected: readonly Bookmark[]
  total: number
  chooseAll: () => void
  changeColor: (color: BookmarkColor | undefined) => void
  remove: () => void
  cancel: () => void
}) {
  const ui = props.ctx.ui
  const [picking, setPicking] = createSignal(false)
  const count = () => props.selected.length
  const sharedColor = () => {
    const color = props.selected[0]?.color
    return props.selected.every(row => row.color === color) ? color : undefined
  }
  let bar!: HTMLDivElement
  focusAfterMount(() => {
    if (bar.isConnected) bar.querySelector("button")?.focus({ preventScroll: true })
  })
  return (
    <div class="ocbm-selection" ref={bar} role="group" aria-label="Selected bookmarks">
      <div>
        <strong aria-live="polite">{count()} selected</strong>
        <ui.Button variant="ghost" size="small" onClick={props.chooseAll}>
          {count() === props.total ? "Deselect all" : "Select all visible"}
        </ui.Button>
        <ui.Button variant="ghost-muted" size="small" onClick={props.cancel}>Cancel</ui.Button>
      </div>
      <div>
        <ui.Button variant="neutral" size="small" icon="outline-text" disabled={!count()}
          onClick={() => setPicking(true)}>Change color</ui.Button>
        <ui.Button variant="ghost" size="small" icon="trash" disabled={!count()}
          onClick={props.remove}>Remove selected</ui.Button>
      </div>
      <Show when={picking() && count() > 0}>
        <ColorPicker ctx={props.ctx} selected={sharedColor()} allowReset={props.selected.some(item => !!item.color)}
          choose={color => {
            setPicking(false)
            props.changeColor(color)
          }} cancel={() => setPicking(false)} />
      </Show>
    </div>
  )
}
