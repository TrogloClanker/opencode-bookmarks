import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"
import { compileGui } from "../../scripts/compile.mjs"
import { conversation, sid } from "./fixture.mjs"

const mac = process.platform === "darwin"
const desktop = process.env.OPENCODE_DESKTOP || (mac && "/Applications/OpenCode.app/Contents/MacOS/OpenCode")
assert(desktop && path.isAbsolute(desktop) && fs.existsSync(desktop),
  "Set OPENCODE_DESKTOP to the absolute path of the OpenCode Desktop executable.")

// Compile into a disposable directory. Never rebuild a plugin watched by a live window.
const root = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-bookmarks-test-"))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const gui = path.join(root, "gui")
compileGui(gui)

const tap = (key, t) => ({ type: "tap", key, t })
const shortcut = (name, t) => ({ type: "key", name, ctrl: true, ...(mac ? { cmd: true } : { shift: true }), t })
const openDrawer = [tap("narrow-view-more", 0.8), tap("narrow-more-opencode-response-bookmarks:bookmarks", 1.22)]
const saveBoth = [shortcut("j", 0.25), shortcut("h", 0.55)]
const [, first, prompt, last] = conversation().messages[sid]
const row = m => "bookmark-row-" + m.id + (m.type === "assistant" ? ":text:0" : "")
const options = m => tap(row(m) + "-options", 1.67)

function run({ text, width = 1120, height = 910, theme = "dark", events = [], files = false, openImport = false, offline = openImport,
  customTheme } = {}) {
  const dir = fs.mkdtempSync(path.join(root, "case-"))
  const config = path.join(dir, "config")
  if (customTheme) {
    fs.mkdirSync(path.join(config, "themes"), { recursive: true })
    fs.writeFileSync(path.join(config, "themes", "fixture.json"), JSON.stringify(customTheme))
  }
  const fixture = conversation(text, files)
  const plugin = offline ? path.join(dir, "gui") : gui
  if (offline) {
    fs.cpSync(gui, plugin, { recursive: true })
    fs.copyFileSync(new URL("./host.cjs", import.meta.url), path.join(plugin, "init.js"))
    const data = { sid, messages: fixture.messages[sid], openImport }
    fs.writeFileSync(path.join(plugin, "data.js"), "module.exports = " + JSON.stringify(data))
  }
  fs.writeFileSync(path.join(dir, "fixture.json"), JSON.stringify(fixture))
  fs.writeFileSync(path.join(dir, "keys.json"), JSON.stringify({ events }))
  const frames = Math.ceil(60 * (events.at(-1)?.t ?? 0)) + 48
  execFileSync(desktop, [
    "--plugin-dir", plugin, "--fixture", "fixture.json", "--session", sid,
    "--theme", theme, "--size", width + "x" + height, "--scale", "1",
    "--frames", String(frames), "--script", "keys.json", "--tree", "ui.json", "--snap", "ui.png",
  ], {
    cwd: dir, timeout: 30000, stdio: "pipe",
    // Keep CPU detection independent of the user's shell initialization.
    env: { ...process.env, HOME: dir, RUNE_DIRS_ROOT: path.join(dir, "profile"), OPENCODE_CONFIG_DIR: config },
  })
  const { elements } = JSON.parse(fs.readFileSync(path.join(dir, "ui.json"), "utf8"))
  const get = key => {
    const node = elements.find(e => e.key === key)
    assert(node, "Missing control " + key)
    return node
  }
  return { elements, get }
}

const prose = { prose: "All tests passed." }
const endings = {
  ...prose, h1: "# Heading", h2: "## Heading", h3: "### Heading",
  h4: "#### Heading", h5: "##### Heading", h6: "###### Heading",
  code: "```ts\nrun()\n```", table: "| A | B |\n|---|---|\n| 1 | 2 |",
  divider: "Done.\n\n---", image: "![Chart](chart.png)", math: "Sum\n\n\\[x + y\\]",
}

for (const [width, theme, samples] of [
  [1120, "dark", endings], [420, "light", endings],
  [767, "light", prose], [768, "dark", prose],
]) {
  for (const [ending, text] of Object.entries(samples)) {
    test(`${width} pt, ${theme}, ${ending} — both buttons align beside Copy`, () => {
      const { elements, get } = run({ width, theme, text })
      const copies = elements.filter(e => e.key === "copy" && e.path.includes("/reply-footer/"))
      assert.equal(copies.length, 2)
      for (const [i, message] of [first, last].entries()) {
        const [x, y, w, h] = get("bookmark-" + message.id).rect
        const [cx, cy, , ch] = copies[i].rect
        assert.equal(w, width < 768 ? 14 : 20)
        assert(x >= 0 && x + w <= cx && cx - x - w <= 3, "Check the hit targets beside Copy")
        assert(h === ch && Math.abs(y - cy) < 0.1, `Bookmark y=${y}, Copy y=${cy}`)
      }
    })
  }
}

test("the prompt context menu has a single bookmark action", () => {
  const [left, top, w, h] = run().get("text-" + prompt.id).rect
  const point = { x: left + w / 2, y: top + h / 2 }
  const { elements } = run({ events: [
    { type: "move", t: 0.27, ...point }, { type: "down", button: "secondary", t: 0.41, ...point },
    { type: "up", button: "secondary", t: 0.46, ...point },
  ] })
  assert.equal(elements.filter(e => e.label === "Bookmark prompt").length, 1)
})

test("the shortcut opens the panel with both kinds, sorting and cleanup", () => {
  const { get, elements } = run({ offline: true, events: [...saveBoth, shortcut("k", 0.8), tap("bookmarks-options", 1.45)] })
  assert.match(get("filter-all").label, /All\s+2/)
  assert.match(get("filter-prompt").label, /Prompts\s+1/)
  assert.match(get("filter-response").label, /Responses\s+1/)
  get("bookmark-menu-manual")
  get("bookmark-menu-all")
  assert(!elements.some(e => e.key === "bookmark-menu-import"))
})

test("the panel shortcut hides and reopens the same bookmarks", () => {
  const hide = [...saveBoth, shortcut("k", 0.9), shortcut("k", 1.6)]
  const hidden = run({ offline: true, events: hide })
  assert(!hidden.elements.some(e => e.key === "filter-all" && e.rect[0] < 1120))

  const { get } = run({ offline: true, events: [...hide, shortcut("k", 2.4)] })
  assert.match(get("filter-all").label, /All\s+2/)
  for (const message of [prompt, last]) get(row(message) + "-jump")
})

for (const [action, key, target] of [
  ["Previous", mac ? "Up" : "PageUp", "u-" + prompt.id],
  ["Next", mac ? "Down" : "PageDown", "t-" + last.id + "-0"],
]) {
  test(`${action} reaches the second bookmark in its direction with the panel closed`, () => {
    // Start at the end of a long reply. Two presses must reach different turns.
    const text = Array.from({ length: 65 }, (_, i) => "Sample paragraph " + (i + 1)).join("\n\n")
    const { get } = run({ offline: true, text, events: [...saveBoth, shortcut(key, 1.1), shortcut(key, 2.7)] })
    // Desktop pulses the destination row. Check the actual target, independent of theme color.
    const rows = ["u-" + prompt.id, "t-" + last.id + "-0"]
    assert.deepEqual(rows.filter(id => !get(id).fill.endsWith("00")), [target])
  })
}

test("Manual order accepts a drag from the last bookmark onto the first", () => {
  const events = [
    ...saveBoth, tap("bookmark-" + first.id, 0.8), shortcut("k", 1.2),
    tap("bookmarks-options", 6.1), tap("bookmark-menu-manual", 6.5),
  ]
  const order = get => [first, prompt, last].map(row)
    .sort((a, b) => get(a + "-grip").rect[1] - get(b + "-grip").rect[1])
  const { get } = run({ offline: true, events })
  const [top, middle, bottom] = order(get)
  const center = ([x, y, w, h]) => ({ x: x + w / 2, y: y + h / 2 })
  const from = center(get(bottom + "-grip").rect)
  const to = center(get(top + "-jump").rect)
  const moved = run({ offline: true, events: [
    ...events,
    { type: "move", t: 7, ...from },
    { type: "down", button: "primary", t: 7.15, ...from },
    { type: "move", t: 7.3, x: from.x + 8, y: from.y - 10 },
    { type: "move", t: 7.45, x: from.x + 18, y: (from.y + to.y) / 2 },
    { type: "move", t: 7.6, ...to },
    { type: "up", button: "primary", t: 7.88, ...to },
  ] })
  assert.deepEqual(order(moved.get), [bottom, top, middle])
})

test("only the import command offers a reader, offline backup and cancel", () => {
  const { elements } = run({ openImport: true, width: 420 })
  for (const label of ["Read from this computer", "Use JSON backup", "Cancel"])
    assert.equal(elements.filter(e => e.label === label).length, 1, label)
})

test("the optional reader asks before downloading, then Cancel returns to a working panel", () => {
  const events = [tap("plugin-prompt-confirm", 0.94)]
  const prompt = run({ openImport: true, events })
  assert.equal(prompt.get("plugin-prompt-confirm").label, "Download and run")
  const panel = run({ openImport: true, events: [
    ...events, tap("plugin-prompt-cancel", 2), shortcut("j", 2.45), shortcut("k", 3.1),
  ] })
  assert.match(panel.get("filter-response").label, /Responses\s+1/)
})

test("a narrow response click saves only the requested message, removal offers Undo", () => {
  const click = t => tap("bookmark-" + last.id, t)
  const removed = run({ width: 420, offline: true, events: [click(0.3), click(0.7)] })
  assert.equal(removed.get("toast-action-0").label, "Undo")
  assert.equal(removed.get("bookmark-" + last.id).label, "Bookmark response")
  const { get } = run({ width: 420, offline: true, events: [click(0.3), click(0.7), tap("toast-action-0", 1.1)] })
  assert.equal(get("bookmark-" + first.id).label, "Bookmark response")
  assert.equal(get("bookmark-" + last.id).label, "Remove response bookmark")
})

for (const height of [450, 910]) {
  test(`More → Bookmarks fits inside a 420 × ${height} window`, () => {
    const { get } = run({ width: 420, height, offline: true, events: [...saveBoth, ...openDrawer] })
    const [, top, , h] = get("narrow-more-sheet").rect
    const [x, y, width, listHeight] = get("bookmarks-list-" + sid + "all").rect
    assert(x >= 0 && x + width <= 420 && y > top && listHeight > 120 && y + listHeight <= top + h)
    get(row(prompt) + "-jump")
    get(row(last) + "-jump")
  })
}

test("Escape dismisses the drawer after selecting a bookmark", () => {
  const { get, elements } = run({ width: 420, offline: true, events: [
    ...saveBoth, ...openDrawer, tap(row(prompt) + "-jump", 1.6), { type: "key", name: "Escape", t: 1.95 },
  ] })
  assert(!elements.some(e => e.key === "narrow-more-sheet"))
  get("text-" + prompt.id)
})

for (const width of [420, 1120]) {
  const open = width === 420 ? openDrawer : [shortcut("k", 0.8)]
  for (const compact of [false, true]) {
    test(`${compact ? "compact rows place the eye beside" : "regular rows stack the eye above"} the menu at ${width} pt`, () => {
      const events = [...saveBoth, ...open]
      // Let the two quick-save Undo notices clear before clicking in the drawer.
      if (compact) events.push(tap("bookmarks-options", 6.1), tap("bookmark-menu-compact", 6.5))
      const { get, elements } = run({ width, offline: true, events })
      for (const message of [prompt, last]) {
        const key = row(message)
        const { rect: [x, y, w, h], label } = get(key + "-view")
        const [menuX, menuY, menuW, menuH] = get(key + "-options").rect
        const [left, top, jumpW, jumpH] = get(key + "-jump").rect
        assert.equal(label, "View full message")
        assert(w > 0 && h > 0 && menuX + menuW <= width)
        assert.equal(w, menuW)
        assert.equal(h, menuH)
        if (compact) {
          assert.equal(y, menuY)
          assert(x + w <= menuX, "The eye must sit to the left of the menu")
        } else {
          assert.equal(x, menuX)
          assert(y + h <= menuY, "The eye must be above the menu with separate hit targets")
        }
        assert(jumpW > 0 && left + jumpW <= x && top <= y && top + jumpH >= menuY + menuH)
        const lines = elements.filter(e => e.text && e.path.includes("/" + key + "-jump/"))
        assert.equal(lines.length, compact ? 1 : 2)
        if (compact) assert(lines[0].rect[3] <= 20, "The compact title must fit on one line")
      }
      if (compact) {
        const tops = [prompt, last].map(message => get(row(message) + "-view").rect[1])
        assert.equal(Math.abs(tops[1] - tops[0]), 33, "Compact rows are 30 pt tall with a 3 pt gap")
      }
    })
  }

  test(`the eye opens the full Markdown response at ${width} pt`, () => {
    const { get } = run({ width, offline: true, text: "## Results\n\n**Passed!**\n\n```ts\nconst ok = true\n```",
      events: [shortcut("j", 0.25), ...open, tap(row(last) + "-view", 1.67)] })
    assert(get("bookmark-markdown").rect[3] > 60)
    if (width === 420) get("narrow-more-sheet")
  })
}

test("the drawer reader shows the filename without a text copy action", () => {
  const { elements } = run({ width: 420, offline: true, files: true, events: [
    shortcut("h", 0.25), ...openDrawer, options(prompt), tap("bookmark-menu-view", 1.99),
  ] })
  assert(elements.some(e => e.text === "notes.txt" && e.path.includes("/bookmark-original-")))
  assert(!elements.some(e => e.label === "Copy" && e.path.includes(":panel:bookmarks:")))
})

test("the prompt eye shows literal text in place without navigating away", () => {
  const { get, elements } = run({ width: 420, offline: true, events: [
    shortcut("h", 0.25), ...openDrawer, tap(row(prompt) + "-view", 1.7),
  ] })
  get("narrow-more-sheet")
  assert(elements.some(e => e.text === prompt.text && e.path.includes("/bookmark-original-" + prompt.id)))
})

test("the full message buttons wrap inside a 280 pt drawer", () => {
  const { elements } = run({ width: 280, offline: true, events: [
    shortcut("h", 0.25), ...openDrawer, tap(row(prompt) + "-view", 1.7),
  ] })
  const reader = elements.filter(e => e.path.includes(":panel:bookmarks:"))
  const back = reader.find(e => e.label === "Back to bookmarks")
  const copy = reader.find(e => e.label === "Copy")
  assert(back && copy)
  assert(copy.rect[1] >= back.rect[1] + back.rect[3])
  assert(copy.rect[0] + copy.rect[2] <= 280 - back.rect[0])
})

test("re-saving a selected message clears its selection and disables batch actions", () => {
  const selected = [...saveBoth, shortcut("k", 0.8), tap("bookmarks-options", 1.45),
    tap("bookmark-menu-select", 1.77), tap(row(last) + "-jump", 2.12)]
  assert(!run({ offline: true, events: selected }).get("bookmark-colors").disabled)
  const { get } = run({ offline: true, events: [...selected, shortcut("j", 2.5), shortcut("j", 2.9)] })
  assert.match(get("filter-all").label, /All\s+2/)
  get(row(last) + "-check")
  assert.equal(get("bookmark-colors").disabled, true)
})

test("Undo restores a removed bookmark without reopening its reader", () => {
  const { get, elements } = run({ offline: true, events: [
    shortcut("j", 0.25), shortcut("k", 0.8), tap(row(last) + "-view", 1.48),
    shortcut("j", 6.1), tap("toast-action-0", 6.6),
  ] })
  get(row(last) + "-view")
  assert(!elements.some(e => e.key === "bookmark-markdown"))
})

test("the inline color picker offers eight colors and marks the saved choice", () => {
  const { get, elements } = run({ offline: true, events: [
    shortcut("j", 0.25), shortcut("k", 0.8), options(last), tap("bookmark-menu-colors", 2),
    tap("bookmark-color-blue", 2.3), tap(row(last) + "-options", 2.6), tap("bookmark-menu-colors", 2.95),
  ] })
  assert.equal(get("bookmark-color-blue").label, "Blue, selected")
  assert.equal(elements.filter(e => e.key?.startsWith("bookmark-color-") && e.role === "button" &&
    e.key !== "bookmark-color-reset").length, 8)
  get("bookmark-color-reset")
})

// Exercise the desktop theme loader, including a same-scheme switch.
// The settings key sequence below is specific to the macOS Desktop client.
for (const theme of ["dark", "light"]) {
  test(`recolors existing rows after switching to a custom ${theme} theme`, { skip: !mac }, () => {
    const palette = { primary: "#335599", success: "#117733", warning: "#996633", error: "#aa2222", info: "#0044bb" }
    // Desktop can derive different backgrounds from the same neutral seed across patches.
    const variant = (neutral, ink) => ({
      palette: { ...palette, neutral, ink },
      v2Overrides: { "v2-background-bg-base": neutral },
    })
    const customTheme = {
      id: "bookmarks-test", name: "Bookmarks fixture",
      dark: variant("#555555", "#ffffff"),
      light: variant("#cccccc", "#111111"),
    }
    const { get, elements } = run({ offline: true, theme, customTheme, events: [
      shortcut("j", 0.25), shortcut("k", 0.8), options(last), tap("bookmark-menu-colors", 2),
      tap("bookmark-color-blue", 2.3), { type: "key", name: ",", t: 2.7, cmd: true },
      tap("settings-nav-appearance", 3.1), tap("settings-theme-select", 3.45),
      ...[..."book"].map((name, i) => ({ type: "key", name, t: 3.75 + i * 0.07 })),
      tap("settings-theme-opt-bookmarks-test", 4.3), tap("settings-back", 4.8),
    ] })
    const dark = theme === "dark"
    assert.equal(get("side-panel").fill, dark ? "#555555ff" : "#ccccccff")
    const texts = elements.filter(e => e.path.includes(row(last) + "-jump/") && e.text)
    assert.equal(texts.length, 2)
    assert.equal(texts[0].color, texts[1].color)
    assert.notEqual(texts[0].color, dark ? "#81adffff" : "#1858b6ff")
  })
}
