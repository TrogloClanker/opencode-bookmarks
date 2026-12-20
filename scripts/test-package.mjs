import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))

test("the test reader setup follows the pinned release and never installs a mismatched file", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-bookmarks-readers-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.mkdirSync(path.join(dir, "scripts"))
  fs.mkdirSync(path.join(dir, "native"))
  fs.copyFileSync(path.join(root, "scripts/fetch-readers.mjs"), path.join(dir, "scripts/fetch-readers.mjs"))
  const manifest = JSON.stringify({ tag: "v1.2.3", readers: [
    { name: "test-reader", size: 3, sha256: createHash("sha256").update("abc").digest("hex") },
  ] })
  const pins = path.join(dir, "native/readers.json")
  const target = path.join(dir, "release/v1.2.3/bin/test-reader")
  fs.writeFileSync(pins, manifest)
  function run(bytes) {
    const script = `
      globalThis.fetch = async url => {
        if (url !== "https://github.com/TrogloClanker/opencode-bookmarks/releases/download/v1.2.3/test-reader")
          throw new Error("Wrong URL")
        return new Response(${JSON.stringify(bytes)})
      }
      await import("./scripts/fetch-readers.mjs")
    `
    return execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: dir, encoding: "utf8", stdio: "pipe",
    })
  }
  assert.throws(() => run("bad"), /Verification failed/)
  assert(!fs.existsSync(target))
  assert.match(run("abc"), /Downloaded and verified/)
  assert.equal(fs.readFileSync(target, "utf8"), "abc")
  assert.match(run("bad"), /Verified test-reader/)
  assert.equal(fs.readFileSync(pins, "utf8"), manifest)
})

function checkout(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-bookmarks-pack-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const file of ["package.json", "tsconfig.json", "README.md", "LICENSE", "assets", "src", "test", "scripts", "native"]) {
    fs.cpSync(path.join(root, file), path.join(dir, file), { recursive: true })
  }
  fs.symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"), "junction")
  return dir
}

const optional = ["import.js", "reader.js", "THIRD-PARTY-NOTICES.txt"]
function checkBuild(dir, importer) {
  const gui = path.join(dir, "gui")
  const manifest = fs.readFileSync(path.join(gui, "plugin.toml"), "utf8")
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json")))
  assert(manifest.includes(`id = "${pkg.name}"`))
  assert(manifest.includes(`version = "${pkg.version}"`))
  assert(manifest.includes('name = "bookmarks"'))
  assert(manifest.includes('name = "view"'))
  assert.equal(manifest.includes("v1MigrationComplete"), importer)
  const capabilities = manifest.match(/^capabilities\s*=\s*(.+)$/m)
  assert.deepEqual(capabilities ? JSON.parse(capabilities[1]) : [], importer ? ["process", "network"] : [])
  for (const file of optional) assert.equal(fs.existsSync(path.join(gui, file)), importer, file)
  assert.equal(fs.readFileSync(path.join(gui, "init.js"), "utf8").includes('require("./import")'), importer)
  if (!importer) {
    for (const file of fs.readdirSync(gui).filter(name => name.endsWith(".js"))) {
      assert.doesNotMatch(fs.readFileSync(path.join(gui, file), "utf8"),
        /registerImport|legacyBookmarks|readBackup|read-v1-|FetchAsync|RunAsync|\.\/reader|v1MigrationComplete/, file)
    }
  }
}

test("npm pack defaults to Standard and removes a previously built importer from the watched GUI", t => {
  const dir = checkout(t)
  execFileSync(process.execPath, ["scripts/build.mjs", "--with-importer"], { cwd: dir })
  checkBuild(dir, true)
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
  for (const name of ["README.md", "LICENSE", "gui/init.js", "gui/storage.js", "gui/plugin.toml", "gui/icons/bookmark.svg"])
    assert(files.includes(name), name)

  // The README uses both Markdown images and HTML images with explicit widths.
  const readme = fs.readFileSync(path.join(dir, "README.md"), "utf8")
  const links = readme.matchAll(/(?:\]\(|\bsrc=["'])(?:\.\/)?(assets\/[^"')\s]+)/g)
  const expected = new Set(Array.from(links, match => match[1]))
  assert(expected.size > 0, "Expected local images in README.md")
  assert.deepEqual(new Set(files.filter(name => name.startsWith("assets/"))), expected,
    "Package exactly the assets referenced in README.md")

  checkBuild(dir, false)
  for (const file of optional) assert(!files.includes("gui/" + file))
  assert(!files.some(name => name.startsWith("gui/bin/") || name.includes("read-v1-") || name.endsWith(".exe")))
  assert(!fs.existsSync(path.join(dir, "dist/native")))
})

test("release packaging creates both builds without changing the active plugin", t => {
  const dir = checkout(t)
  execFileSync(process.execPath, ["scripts/build.mjs"], { cwd: dir })
  checkBuild(dir, false)
  execFileSync(process.execPath, ["scripts/packages.mjs"], { cwd: dir })
  checkBuild(dir, false)
  const { name, version, license } = JSON.parse(fs.readFileSync(path.join(dir, "package.json")))
  assert.equal(license, "MIT")
  const notice = fs.readFileSync(path.join(dir, "LICENSE"))
  const release = path.join(dir, "release", "v" + version)
  const readme = fs.readFileSync(path.join(dir, "README.md"), "utf8")
  for (const importer of [false, true]) {
    const base = name + "-" + version + (importer ? "-with-importer" : "")
    for (const ext of ["zip", "tgz"]) {
      const file = base + "." + ext
      assert(fs.statSync(path.join(release, file)).size > 0)
      assert(readme.includes("/download/v" + version + "/" + file + ")"))
    }
    const unpacked = path.join(dir, base)
    fs.mkdirSync(unpacked)
    execFileSync("tar", ["-xzf", path.join(release, base + ".tgz"), "-C", unpacked])
    assert.deepEqual(fs.readFileSync(path.join(unpacked, "package", "LICENSE")), notice)
    checkBuild(path.join(unpacked, "package"), importer)
  }
})
