import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createInterface } from "node:readline"
import { after, test } from "node:test"
import { compileGui } from "../../scripts/compile.mjs"
import { conversation, sid } from "./fixture.mjs"
import { desktop, mac, row, runDesktop, shortcut, tap } from "./harness.mjs"

const cli = process.env.OPENCODE_CLI || (mac && path.resolve(path.dirname(desktop), "../Resources/opencode-cli"))
assert(cli && path.isAbsolute(cli) && fs.existsSync(cli),
  "Set OPENCODE_CLI to the absolute path of the OpenCode CLI (2.6.6 or later).")

const root = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-bookmarks-remote-"))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const plugin = path.join(root, "package")
compileGui(path.join(plugin, "gui"))
fs.copyFileSync(new URL("../../package.json", import.meta.url), path.join(plugin, "package.json"))

// Remote clients use an empty profile. Never inherit real settings or server credentials.
function profile(plugins = []) {
  const home = fs.mkdtempSync(path.join(root, "home-"))
  const config = path.join(home, "config", "opencode")
  fs.mkdirSync(config, { recursive: true })
  const file = path.join(config, "opencode.json")
  fs.writeFileSync(file, JSON.stringify({ plugins }))
  const env = {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: home, TEMP: home, TMP: home,
    APPDATA: path.join(home, "roaming"), LOCALAPPDATA: path.join(home, "local"),
    OPENCODE_TEST_HOME: home, RUNE_DIRS_ROOT: path.join(home, "rune"),
    OPENCODE_CONFIG: file, OPENCODE_CONFIG_DIR: config, OPENCODE_SERVER_USERNAME: "opencode",
    OPENCODE_DISABLE_AUTOUPDATE: "true", OPENCODE_DISABLE_MODELS_FETCH: "true",
  }
  for (const dir of ["config", "data", "cache", "state"]) env["XDG_" + dir.toUpperCase() + "_HOME"] = path.join(home, dir)
  return env
}

async function serve(t, name, packageDir = plugin) {
  const password = randomUUID()
  const env = profile([packageDir])
  const child = spawn(cli, ["serve", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd: env.HOME, env: { ...env, OPENCODE_SERVER_PASSWORD: password }, stdio: ["ignore", "pipe", "inherit"],
  })
  await once(child, "spawn")
  const closed = once(child, "close")
  t.after(async () => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000)
    child.kill()
    try { await closed } finally { clearTimeout(timer) }
  })
  const lines = createInterface({ input: child.stdout, signal: AbortSignal.timeout(15000) })
  let url
  for await (const line of lines) {
    url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    if (url) break
  }
  assert(url, "OpenCode did not announce a loopback address")

  async function post(endpoint, data) {
    const res = await fetch(url + "/api/" + endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json", Authorization: "Basic " + Buffer.from("opencode:" + password).toString("base64") },
      body: JSON.stringify(data),
    })
    assert(res.ok, endpoint + " failed with HTTP " + res.status)
    return (await res.json()).data
  }

  // Use real project metadata, but force the same session and message IDs on both servers.
  const info = await post("session", { title: "Scratch" })
  // The final paragraph is beyond the preview so the reader has to fetch the original.
  const messages = conversation(name + " response\n\n" + "Sample text. ".repeat(14) + "\n\n" + name + " original").messages[sid]
  messages.at(-2).text = name + " prompt"
  const session = await post("experimental/session/import", { info: { ...info, id: sid, title: name }, messages })
  assert.equal(session.id, sid)
  // Desktop treats literal 127.0.0.1 as a local sidecar. The mapped address keeps
  // traffic on loopback while exercising remote plugin discovery and storage.
  return { name, password, url: url.replace("127.0.0.1", "[::ffff:127.0.0.1]") }
}

function client(plugins = []) {
  const env = profile(plugins)
  return (server, events) => runDesktop({
    dir: fs.mkdtempSync(path.join(env.HOME, "run-")), events, minFrames: 180,
    args: ["--server", server.url, "--live", "--harness-writes", "--realtime"],
    env: { ...env, OPENCODE_SERVER_PASSWORD: server.password },
  })
}

const [, , prompt, response] = conversation().messages[sid]
const enable = tap("plugin-trust-enable", 2)
const saveBoth = [enable, shortcut("j", 2.8), shortcut("h", 3.3), shortcut("k", 3.8)]

function checkList({ get, elements }, server, kinds) {
  assert.equal(get("title-heading").label, server.name)
  assert.equal(get("filter-all").label.trim().replace(/\s+/g, " "), "All " + kinds.length)
  const rows = elements.filter(e => e.key?.startsWith("bookmark-row-") && e.key.endsWith("-jump"))
  assert.equal(rows.length, kinds.length)
  for (const kind of kinds) {
    const label = get(row(kind === "prompt" ? prompt : response) + "-jump").label
    assert(label.startsWith(server.name + " " + kind), "Unexpected " + kind + " on " + server.name + ": " + label)
    assert(!label.includes("original"))
  }
}

test("remote prompt and response bookmarks survive a Desktop restart", async t => {
  const alpha = await serve(t, "Alpha")
  const open = client()
  checkList(open(alpha, saveBoth), alpha, ["prompt", "response"])
  const restored = open(alpha)
  checkList(restored, alpha, ["prompt", "response"])
  assert.equal(restored.get("bookmark-" + response.id).label, "Remove response bookmark")
})

test("switching builds changes permissions and preserves both bookmarks in one local profile", async t => {
  const dir = path.join(root, "switch-test")
  fs.cpSync(plugin, dir, { recursive: true })
  const server = await serve(t, "Switch", dir)
  const local = { ...server, url: server.url.replace("[::ffff:127.0.0.1]", "127.0.0.1") }
  const open = client([dir])
  checkList(open(local, saveBoth), local, ["prompt", "response"])

  for (const importer of [true, false]) {
    const gui = path.join(dir, "gui")
    fs.rmSync(gui, { recursive: true })
    compileGui(gui, { importer })
    const prompt = open(local)
    for (const capability of ["network", "process"]) {
      assert.equal(prompt.elements.some(e => e.text === capability || e.label === capability), importer)
    }
    const state = prompt.elements.some(e => e.key === "plugin-trust-enable") ? open(local, [enable]) : prompt
    checkList(state, local, ["prompt", "response"])
  }
})

test("v1 import distinguishes a local sidecar from a remote connection with the same IDs", async t => {
  const dir = path.join(root, "import-test")
  compileGui(path.join(dir, "gui"), { importer: true })
  fs.copyFileSync(path.join(plugin, "package.json"), path.join(dir, "package.json"))
  // Trigger only the command. Do not select a source or access any old databases.
  fs.copyFileSync(new URL("./host.cjs", import.meta.url), path.join(dir, "gui/init.js"))
  fs.writeFileSync(path.join(dir, "gui/data.js"), "module.exports = { openImport: true }")
  const remote = await serve(t, "Import", dir)
  const local = { ...remote, url: remote.url.replace("[::ffff:127.0.0.1]", "127.0.0.1") }
  const blocked = client()(remote, [enable])
  assert(blocked.elements.some(e => e.label?.includes("local OpenCode server") || e.text?.includes("local OpenCode server")))
  const allowed = client([dir])(local, [enable])
  for (const label of ["Read from this computer", "Use JSON backup"]) {
    assert(!blocked.elements.some(e => e.label === label))
    assert(allowed.elements.some(e => e.label === label))
  }
})

test("one Desktop profile isolates identical session and message IDs across remote servers", async t => {
  const alpha = await serve(t, "Alpha")
  const beta = await serve(t, "Beta")
  const open = client()
  checkList(open(alpha, saveBoth), alpha, ["prompt", "response"])
  checkList(open(beta, [enable]), beta, [])
  checkList(open(beta, [shortcut("j", 2)]), beta, ["response"])
  checkList(open(alpha), alpha, ["prompt", "response"])
  checkList(open(beta), beta, ["response"])

  // Verify a fresh message read from the active server, independently of the stored preview.
  const reader = open(beta, [tap(row(response) + "-view", 2)])
  reader.get("bookmark-markdown")
  assert(reader.elements.some(e => e.path.includes("/bookmark-markdown/") && e.text === "Beta original"),
    "Expected the full response from Beta, including the text beyond the saved preview")
})
