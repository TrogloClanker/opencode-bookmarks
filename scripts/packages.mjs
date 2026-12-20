import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { compileGui } from "./compile.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const { name, version } = JSON.parse(fs.readFileSync(path.join(root, "package.json")))
const output = path.join(root, "release", "v" + version)
const work = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-bookmarks-packages-"))

// Build in separate trees. Packaging the importer must never change the
// permissions of a plugin that Desktop is watching in the source checkout.
function pack(importer) {
  const suffix = importer ? "-with-importer" : ""
  const base = name + "-" + version + suffix
  const stage = path.join(work, importer ? "importer" : "standard")
  const dir = path.join(stage, name)
  compileGui(path.join(dir, "gui"), { importer })
  for (const file of ["package.json", "README.md", "LICENSE"]) fs.copyFileSync(path.join(root, file), path.join(dir, file))
  fs.mkdirSync(path.join(dir, "assets"))
  for (const file of fs.readdirSync(path.join(root, "assets"))) {
    if (file.endsWith(".webp")) fs.copyFileSync(path.join(root, "assets", file), path.join(dir, "assets", file))
  }

  // The ordinary prepack hook always builds the standard edition. Use the
  // modules already compiled above and npm's exact file list for both archives.
  const npm = process.env.npm_execpath
  const result = execFileSync(npm ? process.execPath : "npm", [
    ...(npm ? [npm] : []), "pack", "--ignore-scripts", "--json", "--silent",
  ], { cwd: dir, encoding: "utf8", stdio: "pipe" })
  const [archive] = Object.values(JSON.parse(result))
  const tgz = base + ".tgz"
  const zip = base + ".zip"
  fs.renameSync(path.join(dir, archive.filename), path.join(work, tgz))
  const files = archive.files.map(file => name + "/" + file.path).sort()
  // Match npm's fixed archive timestamp and omit machine-specific attributes.
  for (const file of files) fs.utimesSync(path.join(stage, file), 499162500, 499162500)
  const dest = path.join(work, zip)
  const options = { cwd: stage, env: { ...process.env, TZ: "UTC", COPYFILE_DISABLE: "1" } }
  if (process.platform === "win32") execFileSync("tar", ["-a", "-cf", dest, ...files], options)
  else execFileSync("zip", ["-q", "-X", "-9", dest, ...files], options)
  return [tgz, zip]
}

try {
  const files = [...pack(false), ...pack(true)]
  fs.mkdirSync(output, { recursive: true })
  for (const file of files) {
    fs.copyFileSync(path.join(work, file), path.join(output, file))
    console.log("Built", path.relative(root, path.join(output, file)))
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}
