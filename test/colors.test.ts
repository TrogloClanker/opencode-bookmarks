import { expect, it } from "vitest"
import { bookmarkPalette } from "../src/colors"
import { bookmarkColors } from "../src/model"

function theme(base: string, hover: string, selected: string, drawer = base) {
  const tokens: Record<string, string> = {
    "bg-base": base, "bg-weak": drawer, "surface-hover": hover, "surface-selected": selected,
  }
  return { Resolve: (name: string) => tokens[name] } as ThemeService
}

function contrast(first: string, second: string) {
  function brightness(hex: string) {
    const linear = hex.slice(1).match(/../g)!.map(pair => parseInt(pair, 16) / 255)
      .map(c => c > 0.04045 ? Math.pow((c + 0.055) / 1.055, 2.4) : c / 12.92)
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722 + 0.05
  }
  const ratio = brightness(first) / brightness(second)
  return Math.max(ratio, 1 / ratio)
}

it.each([
  [true, "#161616ff", "#ffffff0f", "#ffffff1a", "#46def1"],
  [false, "#ffffffff", "#0000000a", "#0000000a", "#006e7e"],
] as const)("keeps the existing palette when the default colors are readable, dark=%s", (dark, base, hover, selected, cyan) => {
  const inks = bookmarkPalette(theme(base, hover, selected), dark, false)
  expect(inks.normal.cyan).toBe(cyan)
  expect(inks.normal).toEqual(inks.hover)
  expect(inks.normal).toEqual(inks.selected)
})

it.each([
  [true, "#555555ff", "#ffffff0f", "#5f5f5f", "#eeeeeeff"],
  [false, "#ccccccff", "#0000001a", "#b7b7b7", "#232323ff"],
  [false, "#113355ff", "#ffffff00", "#113355", "#543366ff"],
  [true, "#efeeccff", "#eeeeeeff", "#eeeeee", "#552255ff"],
] as const)("keeps each hue legible on %s scheme, background %s, hover %s", (dark, base, hover, blend, selected) => {
  const inks = bookmarkPalette(theme(base, hover, selected), dark, false)
  for (const [colors, background] of [[inks.normal, base], [inks.hover, blend], [inks.selected, selected]] as const) {
    expect(new Set(Object.values(colors)).size).toBe(8)
    for (const key of bookmarkColors) expect(contrast(colors[key], background)).toBeGreaterThanOrEqual(4.5)
  }
})

it("uses the drawer surface even when it has the opposite tone to the side panel", () => {
  const t = theme("#161616ff", "#ffffff00", "#ffffff00", "#eaeaeaff")
  const drawer = bookmarkPalette(t, true, true)
  expect(drawer.normal).not.toEqual(bookmarkPalette(t, true, false).normal)
  for (const key of bookmarkColors) expect(contrast(drawer.normal[key], "#eaeaea")).toBeGreaterThanOrEqual(4.5)
})
