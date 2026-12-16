import { Plugin, Slot, Store, Style } from "@opencode/plugin/gui"
import { createEffect, onCleanup, untrack } from "solid-js"
import { Bookmarks, LibrarySchema } from "./bookmarks"
import { registerBookmarksPanel } from "./panel"
import { bindTimeline, conversationRoot } from "./timeline"
import { synchronize } from "./sync"
import { registerNavigation } from "./navigation"
import { registerQuickBookmarks } from "./shortcuts"
import { defaultView, ViewSchema } from "./order"
import bookmark from "./bookmark.svg?raw"
import pushpin from "./pushpin.svg?raw"
import sortDot from "./sort-dot.svg?raw"
import styles from "./style.css?inline"

export default Plugin.define({
  icons: { bookmark, pushpin, sortDot },
  stores: {
    bookmarks: Store.global(LibrarySchema, { items: [] }),
    view: Store.session(ViewSchema, defaultView),
  },
  setup(ctx) {
    const library = new Bookmarks(ctx.stores.bookmarks, ctx.toast)
    onCleanup(() => library.dispose())
    const { jump, copy } = registerNavigation(ctx, library)
    let timeline: ReturnType<typeof bindTimeline> | undefined
    registerQuickBookmarks(ctx, library, session => timeline?.hovered(session))
    createEffect(() => {
      for (const id of ctx.servers.list()) {
        const server = ctx.servers.get(id)
        if (!server?.connected) continue
        // Follow a replacement data controller after a server restart, but
        // do not subscribe the connection effect to the bookmark list.
        const data = server.data
        const dispose = untrack(() => synchronize(server, library, data))
        onCleanup(dispose)
      }
    })

    ctx.add(Style, styles)
    registerBookmarksPanel(ctx, library, ctx.icons, jump, copy, ctx.stores.view)
    // Each cached timeline has a header. Only use it to scope the bookmark buttons.
    ctx.add(Slot, {
      at: "session.header",
      render(input) {
        let header!: HTMLSpanElement
        createEffect(() => {
          if (!input.active) return
          const session = input.session
          const binding = untrack(() => bindTimeline(conversationRoot(header), session, library, () => {
            ctx.toast.show({ title: "This message isn’t available yet. Try again after it loads.", variant: "error" })
          }))
          timeline = binding
          createEffect(binding.update)
          onCleanup(() => {
            if (timeline === binding) timeline = undefined
            binding.dispose()
          })
        })
        return <span hidden ref={header} />
      },
    })
  },
})
