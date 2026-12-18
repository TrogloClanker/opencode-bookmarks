import { bookmarkColors, type Bookmark, type BookmarkColor } from "./model"

const palette: Record<BookmarkColor, [string, string]> = {
  red: ["#ff736c", "#b62420"], orange: ["#ffab40", "#9d4c00"], yellow: ["#f1da57", "#796400"],
  green: ["#7bdc85", "#167039"], cyan: ["#46def1", "#006e7e"], blue: ["#81adff", "#1858b6"],
  purple: ["#bd95ff", "#6a36b1"], pink: ["#ff88c8", "#a61d68"],
}

type RGB = [number, number, number]
type Inks = Record<BookmarkColor, string>
const textContrast = 4.5

function rgb(hex: string): RGB {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]
}

function mix(a: RGB, b: RGB, fraction: number): RGB {
  const channel = (i: number) => Math.round(a[i] + (b[i] - a[i]) * fraction)
  return [channel(0), channel(1), channel(2)]
}

function luminance(color: RGB) {
  const [r, g, b] = color.map(value => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// Choose the endpoint with greater contrast against this specific background.
function preferWhite(background: number) {
  return 1.05 / (background + 0.05) > (background + 0.05) / 0.05
}

function forSurface(background: RGB, dark: boolean): Inks {
  const luminanceValue = luminance(background)
  const surface = luminanceValue + 0.05
  const lightInk = preferWhite(luminanceValue)
  const extreme: RGB = lightInk ? [255, 255, 255] : [0, 0, 0]
  function readable(ink: RGB) {
    const text = luminance(ink) + 0.05
    return Math.max(text, surface) / Math.min(text, surface) >= textContrast
  }
  const inks = {} as Inks
  for (const color of bookmarkColors) {
    const preferred = palette[color][dark ? 0 : 1]
    if (readable(rgb(preferred))) {
      inks[color] = preferred
      continue
    }
    // Keep each hue and adjust only as far as necessary for readable text.
    const start = rgb(palette[color][lightInk ? 0 : 1])
    let lo = 0, hi = 1
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2
      if (readable(mix(start, extreme, mid))) hi = mid
      else lo = mid
    }
    inks[color] = "#" + mix(start, extreme, hi).map(c => c.toString(16).padStart(2, "0")).join("")
  }
  return inks
}

// Desktop resolves tokens as #RRGGBBAA. Composite translucent highlights
// over the actual panel or drawer before calculating their text contrast.
export function bookmarkPalette(theme: ThemeService, dark: boolean, mobile: boolean) {
  const base = rgb(theme.Resolve(mobile ? "bg-weak" : "bg-base"))
  function overlay(token: "surface-hover" | "surface-selected") {
    const hex = theme.Resolve(token)
    const alpha = hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1
    return forSurface(mix(base, rgb(hex), alpha), dark)
  }
  return { normal: forSurface(base, dark), hover: overlay("surface-hover"), selected: overlay("surface-selected") }
}

function sharedColor(items: Bookmark[]) {
  const first = items[0]?.color
  return first && items.every(item => item.color === first) ? first : undefined
}

export function initialSwatch(items: Bookmark[]) {
  return "bookmark-color-" + (sharedColor(items) ?? bookmarkColors[0])
}

export function colorPicker(ui: UiLibrary, inks: Inks, items: Bookmark[], trigger: string,
  choose: (color?: BookmarkColor) => void, cancel: () => void) {
  const current = sharedColor(items)
  function button(id: string, label: string, child: UiNode, run: () => void) {
    // Keep the tooltip on a child so opening the picker doesn't show it.
    const swatch = ui.box({ w: 26, h: 26, center: true, help: label }, [child])
    // Clip Desktop's focus ring. A neutral fill shows keyboard focus away from the checkmark.
    return ui.box({
      key: "bookmark-color-" + id, role: "button", focusable: true, cursor: "pointer",
      label: id === current ? label + ", selected" : label,
      w: 26, h: 26, center: true, radius: 6, clip: 6, hoverGroup: true, press: "surface-press", onPress: run,
    }, [
      id !== current && ui.box({
        pin: { left: 0, right: 0, top: 0, bottom: 0 }, fill: "surface-selected", revealOnHover: true,
      }),
      swatch,
    ])
  }
  return ui.frame({
    key: "bookmark-color-picker", role: "group", label: "Bookmark color", direction: "row",
    w: "full", wrap: true, gap: 2, pl: 12, pr: 4, pb: 10, focusGroup: true, focusReturn: trigger,
    keys: ["Escape"], onKey: cancel,
  }, [
    ...bookmarkColors.map(color => button(color, color[0].toUpperCase() + color.slice(1),
      ui.box({ w: 16, h: 16, radius: 8, center: true, fill: ui.hex(inks[color]) }, [
        color === current && ui.icon("check", { size: 16, color: ui.hex(preferWhite(luminance(rgb(inks[color]))) ? "#ffffff" : "#000000") }),
      ]), () => choose(color))),
    items.some(item => item.color) && button("reset", "Reset bookmark color",
      ui.icon("reset", { size: 14, color: "icon-base" }), () => choose()),
  ])
}
