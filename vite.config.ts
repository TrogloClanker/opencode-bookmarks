import { gui } from "@opencode/plugin/gui/vite"
import { defineConfig } from "vite"
import solid from "vite-plugin-solid"

// Compile panel JSX in tests but use local copies of the modules Desktop provides.
export default defineConfig(({ mode }) => ({ plugins: mode === "test" ? [solid()] : [gui()] }))
