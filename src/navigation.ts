import { Command, type Context } from "@opencode/plugin/gui"
import { createEffect, createSignal, onCleanup } from "solid-js"
import { inSession, keyOf, type Bookmark, type Bookmarks } from "./bookmarks"
import { conversationOrder } from "./order"
import { bookmarkBindings, shortcutBlocked } from "./shortcuts"
import { originalText, verify } from "./sync"
import { reveal } from "./timeline"

type Request = { visit: object; request: AbortController }

export function registerNavigation(ctx: Context, library: Bookmarks) {
  let navigation: (Request & { key: string }) | undefined
  let copying: Request | undefined
  const [last, setLast] = createSignal<{ visit: object; key: string; savedAt: number }>()
  onCleanup(() => {
    navigation?.request.abort()
    copying?.request.abort()
  })
  createEffect(() => {
    const visit = ctx.sessions.current()?.visit
    if (navigation && navigation.visit !== visit) navigation.request.abort()
    if (copying && copying.visit !== visit) copying.request.abort()
    const previous = last()
    if (previous && (previous.visit !== visit || library.find(previous.key)?.savedAt !== previous.savedAt)) {
      setLast(undefined)
    }
  })

  async function jump(item: Bookmark) {
    const source = ctx.sessions.current()
    if (!source || !inSession(item, source)) return
    const { kind } = item
    const key = keyOf(item)
    if (navigation?.visit === source.visit && navigation.key === key && !navigation.request.signal.aborted) return
    navigation?.request.abort()
    const request = new AbortController()
    navigation = { request, visit: source.visit, key }
    const signal = AbortSignal.any([ctx.signal, request.signal])
    const pending = setTimeout(() => {
      if (signal.aborted) return
      progress = ctx.toast.show({
        title: `Loading bookmarked ${kind}…`, variant: "loading", persistent: true,
        actions: [{ label: "Cancel", run: () => request.abort() }],
      })
    }, 500)
    let progress: ReturnType<typeof ctx.toast.show> | undefined
    try {
      const server = source.server
      const status = await verify(server, item, library, signal)
      signal.throwIfAborted()
      if (ctx.sessions.current()?.visit !== source.visit) return
      if (status === "deleted") {
        ctx.toast.show({ title: `The original ${kind} was deleted. Bookmark removed.` })
        return
      }
      if (!server.connected && !server.data.session.message.get(item.sessionID, item.messageID)) {
        throw new Error("OpenCode is offline. Reconnect and try again.")
      }
      await reveal(ctx, item, signal)
      signal.throwIfAborted()
      if (ctx.sessions.current()?.visit !== source.visit || library.find(key)?.savedAt !== item.savedAt) return
      setLast({ visit: source.visit, key, savedAt: item.savedAt })
    } catch (error) {
      if (request.signal.aborted || ctx.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return
      ctx.toast.show({
        title: "Couldn’t open bookmark",
        description: error instanceof Error ? error.message : `The ${kind} is unavailable. Try again later.`,
        variant: "error",
      })
    } finally {
      clearTimeout(pending)
      progress?.dismiss()
      if (navigation?.request === request) navigation = undefined
    }
  }

  async function copy(item: Bookmark) {
    const session = ctx.sessions.current()
    if (!session || !inSession(item, session)) return
    copying?.request.abort()
    const request = new AbortController()
    copying = { visit: session.visit, request }
    const signal = AbortSignal.any([ctx.signal, request.signal])
    let writing = false
    try {
      const text = await originalText(session.server, item, library, signal)
      if (signal.aborted || ctx.sessions.current()?.visit !== session.visit ||
        library.find(keyOf(item))?.savedAt !== item.savedAt) return
      writing = true
      await ctx.system.copy(text)
      if (!signal.aborted) ctx.toast.show({ title: item.kind === "prompt" ? "Prompt copied" : "Response copied" })
    } catch (error) {
      if (signal.aborted) return
      ctx.toast.show({
        title: "Couldn’t copy bookmark",
        description: writing || !(error instanceof Error) ? "Couldn’t write to the clipboard." : error.message,
        variant: "error",
      })
    } finally {
      if (copying?.request === request) copying = undefined
    }
  }

  const keys = bookmarkBindings(ctx)
  for (const previous of [true, false]) {
    ctx.add(Command, {
      id: previous ? "previous" : "next",
      title: previous ? "Previous bookmark" : "Next bookmark",
      section: "session",
      hidden: true,
      editable: true,
      bind: previous ? keys.previous : keys.next,
      get enabled() {
        const session = ctx.sessions.current()
        return !!session && library.forSession(session).length > 0
      },
      run() {
        const session = ctx.sessions.current()
        if (!session || shortcutBlocked(ctx)) return false
        // The panel has a separate presentation order and may not even be open.
        const items = conversationOrder(library.forSession(session), session)
        if (!items.length) return false
        const current = last()
        const index = current?.visit === session.visit
          ? items.findIndex(item => keyOf(item) === current.key && item.savedAt === current.savedAt) : -1
        const start = previous ? items.length - 1 : 0
        const target = items[index < 0 ? start : index + (previous ? -1 : 1)]
        if (target) return jump({ ...target })
      },
    })
  }
  return { jump, copy }
}
