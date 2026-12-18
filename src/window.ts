import ui = require("@opencode/ui")
import { Bookmarks } from "./bookmarks"
import { registerActions } from "./actions"
import { registerImport } from "./import"
import { navigation } from "./navigation"
import { synchronize } from "./sync"
import { registerPanel } from "./panel"
import { decodeLibrary, type Library } from "./model"

export function registerWindow(ctx: WindowContext) {
  const { Store, Toast } = ctx.services
  // SessionValue evicts after 50 sessions. Keep durable records in the global store.
  const data = Store.Value<Library>("bookmarks", { items: [] })
  let revision = -1
  let value: Library = { items: [] }
  const library = new Bookmarks({
    get value() {
      const v = data.Version()
      if (revision !== v) {
        value = decodeLibrary(data.Get())
        revision = v
      }
      return value
    },
    set(next) { data.Set(next); revision = -1 },
  }, {
    show(options) {
      const handle = Toast.Show({ ...options, duration: options.duration / 1000 })
      return { dismiss: () => handle.Dismiss() }
    },
  })
  ctx.Disposing.Connect(() => library.dispose())
  const nav = navigation(ctx, library)
  registerActions(ctx, ui, library, nav)
  registerImport(ctx, library)
  registerPanel(ctx, ui, library, nav)
  synchronize(ctx, library)
}
