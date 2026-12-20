import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { sid } from "./fixture.mjs"

export const mac = process.platform === "darwin"
export const desktop = process.env.OPENCODE_DESKTOP || (mac && "/Applications/OpenCode.app/Contents/MacOS/OpenCode")
assert(desktop && path.isAbsolute(desktop) && fs.existsSync(desktop),
  "Set OPENCODE_DESKTOP to the absolute path of the OpenCode Desktop executable.")

export const tap = (key, t) => ({ type: "tap", key, t })
export const shortcut = (name, t) => ({ type: "key", name, ctrl: true, ...(mac ? { cmd: true } : { shift: true }), t })
export const row = m => "bookmark-row-" + m.id + (m.type === "assistant" ? ":text:0" : "")

export function runDesktop({ dir, env, args, events = [], width = 1120, height = 910, theme = "dark", minFrames = 0 }) {
  fs.writeFileSync(path.join(dir, "keys.json"), JSON.stringify({ events }))
  const frames = Math.max(minFrames, Math.ceil(60 * (events.at(-1)?.t ?? 0)) + 48)
  execFileSync(desktop, [
    ...args, "--session", sid, "--theme", theme, "--size", width + "x" + height, "--scale", "1",
    "--frames", String(frames), "--script", "keys.json", "--tree", "ui.json", "--snap", "ui.png",
  ], { cwd: dir, timeout: 30000, stdio: "pipe", env })
  const { elements } = JSON.parse(fs.readFileSync(path.join(dir, "ui.json"), "utf8"))
  const get = key => {
    const node = elements.find(e => e.key === key)
    assert(node, "Missing control " + key)
    return node
  }
  return { elements, get }
}
