import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))

test("npm pack includes README assets and removes retired output without replacing the watched GUI directory", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-bookmarks-pack-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const file of ["package.json", "tsconfig.json", "README.md", "assets", "src", "test", "scripts", "native"]) {
    fs.cpSync(path.join(root, file), path.join(dir, file), { recursive: true })
  }
  fs.symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"), "junction")

  const retired = ["gui/old.js", "gui/icons/old.svg", "gui/bin/read-v1-macos-arm64", "gui/old/submodule.js"]
  for (const name of retired) {
    const file = path.join(dir, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, "retired")
  }
  const gui = path.join(dir, "gui")
  const before = fs.statSync(gui).ino
  const npm = process.env.npm_execpath
  const result = execFileSync(npm ? process.execPath : "npm", [
    ...(npm ? [npm] : []), "pack", "--json", "--silent",
  ], { cwd: dir, encoding: "utf8", stdio: "pipe" })
  // npm returns either an array or an object keyed by package name.
  const [archive] = Object.values(JSON.parse(result))
  const files = archive.files.map(file => file.path)
  assert.equal(fs.statSync(gui).ino, before)
  for (const name of retired) {
    assert(!fs.existsSync(path.join(dir, name)), name)
    assert(!files.includes(name), name)
  }
  for (const name of ["README.md", "gui/init.js", "gui/plugin.toml", "gui/icons/bookmark.svg"])
    assert(files.includes(name), name)

  // The README uses both Markdown images and HTML images with explicit widths.
  const readme = fs.readFileSync(path.join(dir, "README.md"), "utf8")
  const links = readme.matchAll(/(?:\]\(|\bsrc=["'])(?:\.\/)?(assets\/[^"')\s]+)/g)
  const expected = new Set(Array.from(links, match => match[1]))
  assert(expected.size > 0, "Expected local images in README.md")
  assert.deepEqual(new Set(files.filter(name => name.startsWith("assets/"))), expected,
    "Package exactly the assets referenced in README.md")

  assert(files.includes("gui/reader.js"))
  assert(files.includes("gui/THIRD-PARTY-NOTICES.txt"))
  assert(!files.some(name => name.startsWith("gui/bin/") || name.includes("read-v1-") || name.endsWith(".exe")))
  assert(!fs.existsSync(path.join(dir, "dist/native")))
})
