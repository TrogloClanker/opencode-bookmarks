import fs from "node:fs"
import ts from "typescript"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json")))
const manifest = fs.readFileSync(path.join(root, "src/plugin.toml"), "utf8")
if (!manifest.includes(`id = "${pkg.name}"`) || !manifest.includes(`version = "${pkg.version}"`))
  throw new Error("Check plugin.toml against package.json")

export function compileGui(output) {
  fs.mkdirSync(path.join(output, "icons"), { recursive: true })
  for (const name of fs.readdirSync(path.join(root, "src"))) {
    const file = path.join(root, "src", name)
    if (name.endsWith(".svg")) fs.copyFileSync(file, path.join(output, "icons", name))
    if (!name.endsWith(".ts")) continue
    const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: false },
      fileName: name,
    })
    fs.writeFileSync(path.join(output, name.replace(/\.ts$/, ".js")), outputText)
  }
  fs.writeFileSync(path.join(output, "plugin.toml"), manifest)
}
