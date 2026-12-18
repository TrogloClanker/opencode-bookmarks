import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

// Build-time dependency only. Check the original SQLite download before
// extracting anything. All six helpers link SQLite into the executable.
const version = "3550000"
const archive = "sqlite-amalgamation-" + version
const checksum = "d1ae05ff834bde94ce8d795034d3727ea12fae09711b96703539ba580b824214"
const targets = {
  "macos-arm64": "aarch64-macos",
  "macos-x64": "x86_64-macos",
  "linux-arm64": "aarch64-linux-musl",
  "linux-x64": "x86_64-linux-musl",
  "windows-arm64.exe": "aarch64-windows-gnu",
  "windows-x64.exe": "x86_64-windows-gnu",
}
const flags = [
  "-Os", "-DNDEBUG", "-DSQLITE_THREADSAFE=0", "-DSQLITE_OMIT_LOAD_EXTENSION",
  "-DSQLITE_TEMP_STORE=3", "-DSQLITE_TRUSTED_SCHEMA=0", "-DSQLITE_DQS=0",
  "-DSQLITE_OMIT_DEPRECATED", "-DSQLITE_OMIT_SHARED_CACHE", "-DSQLITE_DEFAULT_MEMSTATUS=0",
  "-DSQLITE_OMIT_JSON",
]

async function sqliteSource(cache) {
  const zip = path.join(cache, archive + ".zip")
  const cached = fs.existsSync(zip)
  let bytes
  if (cached) bytes = fs.readFileSync(zip)
  else {
    const response = await fetch("https://www.sqlite.org/2026/" + archive + ".zip")
    if (!response.ok) throw new Error("SQLite source download failed (" + response.status + ")")
    bytes = new Uint8Array(await response.arrayBuffer())
  }
  if (createHash("sha3-256").update(bytes).digest("hex") !== checksum)
    throw new Error("SQLite source checksum mismatch")
  if (!cached) fs.writeFileSync(zip, bytes)
  if (process.platform === "win32") execFileSync("tar", ["-xf", zip, "-C", cache])
  else execFileSync("unzip", ["-qo", zip, "-d", cache])
  return path.join(cache, archive)
}

export async function buildHelpers(root, output) {
  const source = path.join(root, "native/read-v1.c")
  const cache = path.join(root, "dist/native")
  const dest = path.join(output, "bin")
  const compiler = execFileSync("zig", ["version"])
  const key = createHash("sha256").update(compiler)
    .update(fs.readFileSync(fileURLToPath(import.meta.url))).update(fs.readFileSync(source)).digest("hex")
  const builds = path.join(cache, key)
  fs.mkdirSync(builds, { recursive: true })
  let sqlite
  for (const [file, target] of Object.entries(targets)) {
    const result = path.join(builds, "read-v1-" + file)
    if (fs.existsSync(result)) continue
    sqlite ??= await sqliteSource(cache)
    console.log("Building bookmark reader for " + target)
    const tmp = result + ".tmp" + (file.endsWith(".exe") ? ".exe" : "")
    execFileSync("zig", ["cc", "-target", target, ...flags, "-s", "-I", sqlite,
      source, path.join(sqlite, "sqlite3.c"), "-o", tmp], { stdio: "inherit" })
    fs.renameSync(tmp, result)
  }
  fs.mkdirSync(dest, { recursive: true })
  for (const file of Object.keys(targets)) {
    const name = "read-v1-" + file
    const destFile = path.join(dest, name)
    fs.copyFileSync(path.join(builds, name), destFile)
    fs.chmodSync(destFile, 0o755)
  }
}
