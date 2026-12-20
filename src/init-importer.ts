import plugin = require("@opencode/plugin")
import { registerImport } from "./import"
import { registerWindow } from "./window"

export = plugin.defineWindow(ctx => {
  const library = registerWindow(ctx)
  registerImport(ctx, library)
})
