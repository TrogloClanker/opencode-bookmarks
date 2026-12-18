import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { compileGui } from "./compile.mjs"
import { buildHelpers } from "./native.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const staging = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-bookmarks-build-"))

// Desktop can watch gui/ directly. Keep the directory in place and only
// retire obsolete output after all modules and helpers have built.
function publish(source, target) {
  fs.mkdirSync(target, { recursive: true })
  if (!fs.lstatSync(target).isDirectory()) throw new Error("Expected an output directory: " + target)
  const stale = new Set(fs.readdirSync(target))
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name)
    const to = path.join(target, entry.name)
    stale.delete(entry.name)
    if (entry.isDirectory()) publish(from, to)
    else fs.cpSync(from, to)
  }
  for (const name of stale) fs.rmSync(path.join(target, name), { recursive: true })
}

try {
  compileGui(staging)
  await buildHelpers(root, staging)
  publish(staging, path.join(root, "gui"))
} finally {
  fs.rmSync(staging, { recursive: true, force: true })
}
