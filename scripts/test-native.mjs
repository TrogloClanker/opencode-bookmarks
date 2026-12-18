import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const osName = { darwin: "macos", win32: "windows", linux: "linux" }[process.platform]
const ext = osName === "windows" ? ".exe" : ""
const bin = fileURLToPath(new URL("../gui/bin/read-v1-" + osName + "-" + process.arch + ext, import.meta.url))
const value = JSON.stringify({ items: [{ title: "Résumé 🔖" }] })

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "bookmarks #100% ąć-"))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const appData = osName === "macos" ? path.join(home, "Library/Application Support") : path.join(home, "config home")
  const file = path.join(appData, "ai.opencode.desktop/drafts.sqlite")
  const run = (args = ["--read-v1"]) => {
    const r = spawnSync(bin, args, {
      env: { ...process.env, HOME: home, APPDATA: appData, XDG_CONFIG_HOME: appData }, encoding: "utf8",
    })
    if (r.error) throw r.error
    assert.equal(r.stderr, "")
    return r
  }
  function create() {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const db = new DatabaseSync(file)
    db.exec("CREATE TABLE state (name TEXT, key TEXT, value TEXT, PRIMARY KEY(name, key))")
    db.exec("INSERT INTO state VALUES ('other','plugin.opencode-response-bookmarks.bookmarks','unrelated')")
    db.exec("INSERT INTO state VALUES ('opencode.global.dat','another.key','unrelated')")
    return db
  }
  const save = db => db.prepare("INSERT INTO state VALUES ('opencode.global.dat', 'plugin.opencode-response-bookmarks.bookmarks', ?)").run(value)
  return { file, run, create, save }
}

test("no arbitrary paths, no creation of missing databases, no unrelated values", t => {
  const { file, run, create } = fixture(t)
  assert.equal(run([file]).status, 1)
  assert.equal(run().status, 2)
  assert.equal(fs.existsSync(file), false)
  create().close()
  const absent = run()
  assert.equal(absent.status, 2)
  assert.equal(absent.stdout, "")
  fs.writeFileSync(file, "bad database")
  assert.equal(run().status, 3)
})

test("reads only committed bookmark data, including uncheckpointed WAL pages", t => {
  const { file, run, create, save } = fixture(t)
  const db = create()
  try {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0")
    save(db)
    db.exec("BEGIN; DELETE FROM state")
    const before = fs.readFileSync(file + "-wal")
    const result = run()
    assert.equal(result.status, 0)
    assert.equal(result.stdout, value)
    assert.deepEqual(fs.readFileSync(file + "-wal"), before)
    db.exec("ROLLBACK")
  } finally { db.close() }
  const before = fs.readFileSync(file)
  assert.equal(run().stdout, value)
  assert.deepEqual(fs.readFileSync(file), before)
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["drafts.sqlite"])
})
