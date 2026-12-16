import { createSignal } from "solid-js"
import { keyOf, type Bookmark } from "./bookmarks"

type Drop = { key: string; side: "before" | "after"; target: string }

// Panel rows always have two contiguous groups. No drag or keyboard move can
// cross the pin boundary, even when one group contains a single visible row.
export function createReorder(rows: () => readonly Bookmark[], move: (key: string, target: string) => void) {
  const [dragging, setDragging] = createSignal<string>()
  const [drop, setDrop] = createSignal<Drop>()

  function cancel() {
    setDragging(undefined)
    setDrop(undefined)
  }

  function neighbor(index: number, step: number) {
    const list = rows()
    const peer = list[index + step]
    return peer && !!peer.pinned === !!list[index]?.pinned ? keyOf(peer) : undefined
  }

  function start(event: DragEvent, index: number) {
    if (!neighbor(index, -1) && !neighbor(index, 1)) {
      event.preventDefault()
      return
    }
    event.stopPropagation()
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move"
      // No prompt, response or bookmark identifier leaves the panel.
      event.dataTransfer.setData("application/x-opencode-bookmark", "move")
    }
    setDragging(keyOf(rows()[index]))
  }

  function over(event: DragEvent, index: number) {
    const key = dragging()
    if (!key) return
    event.stopPropagation()
    const list = rows()
    const from = list.findIndex(item => keyOf(item) === key)
    const row = list[index]
    if (from < 0 || from === index || !!list[from].pinned !== !!row.pinned) {
      setDrop(undefined)
      return
    }
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
    const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
    const middle = bounds.top + bounds.height / 2
    const after = event.clientY > middle || (event.clientY === middle && from < index)
    // Removing the dragged row shifts all following destination slots left.
    const dest = index + Number(after) - Number(from < index)
    if (from === dest) setDrop(undefined)
    else setDrop({ key: keyOf(row), side: after ? "after" : "before", target: keyOf(list[dest]) })
  }

  function finish(event: DragEvent, key: string) {
    const from = dragging()
    if (!from) return
    event.stopPropagation()
    event.preventDefault()
    const dest = drop()
    cancel()
    if (dest?.key === key) move(from, dest.target)
  }

  return { start, over, finish, neighbor, dragging, drop, cancel }
}
