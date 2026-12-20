import ui = require("@opencode/ui")
import { Bookmarks } from "./bookmarks"
import { registerActions } from "./actions"
import { navigation } from "./navigation"
import { synchronize } from "./sync"
import { registerPanel } from "./panel"
import { bookmarkStorage } from "./storage"

export function registerWindow(ctx: WindowContext) {
  const { Store, Toast } = ctx.services
  // SessionValue evicts after 50 sessions. Keep durable records in the global store.
  const data = Store.Value<unknown>("bookmarks", { items: [] })
  const storage = bookmarkStorage(data, unreadable => {
    Toast.Show({
      title: "Some bookmark data couldn’t be read",
      description: "The unreadable data is preserved. You can copy it for recovery.",
      persistent: true,
      actions: [{ label: "Copy unreadable data", run: () => ctx.services.System.CopyText(JSON.stringify(unreadable)) }],
    })
  })
  const library = new Bookmarks(storage, {
    show(options) {
      const handle = Toast.Show({ ...options, duration: options.duration / 1000 })
      return { dismiss: () => handle.Dismiss() }
    },
  })
  ctx.Disposing.Connect(() => library.dispose())
  const nav = navigation(ctx, library)
  registerActions(ctx, ui, library, nav)
  registerPanel(ctx, ui, library, nav)
  synchronize(ctx, library)
  return library
}
