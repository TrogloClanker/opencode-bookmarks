import plugin = require("@opencode/plugin")
import { registerWindow } from "./window"

export = plugin.defineWindow(registerWindow)
