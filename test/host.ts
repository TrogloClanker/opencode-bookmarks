import { vi } from "vitest"
import { navigation } from "../src/navigation"
import type { Bookmark } from "../src/model"
import { library, sample, session } from "./fixtures"

function signal<T extends unknown[] = []>() {
  const handlers: ((...args: T) => void)[] = []
  let version = 0
  return {
    Connect(handler: (...args: T) => void) { handlers.push(handler) },
    Fire(...args: T) { version++; handlers.forEach(handler => handler(...args)) },
    Version: () => version,
  }
}

export function turn(id: string, timestamp = 1): TurnSummary {
  return { id, messageId: id, text: id, completed: true, steps: 1, timestamp, role: "assistant" }
}

export function host(items: Bookmark[] = [sample], values = new Map<string, unknown>()) {
  const records = signal<[null]>()
  const { bookmarks, events, store } = library(items, () => records.Fire(null))
  const routed = { ...session(), messages: 80 }
  const route = signal()
  const serverEvent = signal<[ServerEvent]>()
  const connected = signal<[boolean]>()
  const read = vi.fn().mockResolvedValue({ ok: false, status: 0 })
  const scroll = vi.fn().mockReturnValue(true)
  const turns = vi.fn(() => [turn("latest", 100)])
  const toast = { Update: vi.fn(), Dismiss: vi.fn() }
  const theme = { dark: true }
  let open: PopoverOpenSpec | undefined
  const services = {
    App: { Platform: "macos", Version: "2.6.3", PluginDataDir: () => "/app/data/bookmarks" },
    Process: { RunAsync: vi.fn<(spec: ProcessSpec) => Promise<ProcessOutput>>() },
    I18n: { Direction: vi.fn(() => "ltr") },
    Theme: {
      Changed: signal(),
      Resolve: vi.fn((token: string): string => {
        if (token.startsWith("surface-")) return theme.dark ? "#ffffff0f" : "#0000000a"
        return theme.dark ? "#161616ff" : "#ffffffff"
      }),
    },
    Sessions: { Routed: () => routed, RoutedChanged: route },
    Server: {
      EncodeUri: encodeURIComponent, RequestAsync: read, Connected: connected, IsLive: () => true,
      OnEvent: vi.fn(() => serverEvent),
    },
    System: { CopyText: vi.fn() },
    Timeline: { ActiveMessage: vi.fn(), Turns: turns, ScrollToMessage: scroll, Changed: signal() },
    Layout: { OpenPanel: vi.fn(), HidePanel: vi.fn(), Focus: vi.fn(), PanelState: vi.fn(() => "visible"),
      Narrow: vi.fn(() => false), RegionFocused: vi.fn(() => false) },
    Dialog: { AnyOpen: vi.fn(() => false), ConfirmAsync: vi.fn(), PromptAsync: vi.fn() },
    Popover: {
      Open: vi.fn((spec: PopoverOpenSpec) => { open = spec }),
      IsOpen: (id: string) => open?.id === id,
      Close: vi.fn(() => { open = undefined }),
    },
    Toast: { Show: vi.fn((_options: ToastSpec) => toast), Error: vi.fn(), Info: vi.fn(), Success: vi.fn() },
    Store: {
      Value: (name: string, fallback: unknown) => ({
        Get: () => values.get(name) ?? fallback,
        Set: (value: unknown) => { values.set(name, value) },
        Version: () => name === "bookmarks" ? records.Version() : values.size,
        Changed: records,
      }),
      SessionValue: (_name: string, fallback: unknown) => ({
        Get: () => fallback,
        Set: (_sid: string, value: unknown) => { fallback = value },
        Version: () => 1,
      }),
    },
  }
  const commands: Record<string, CommandSpec> = {}
  const menus: Record<string, MenuItemSpec> = {}
  const panels: Record<string, PanelSpec> = {}
  const popovers: Record<string, PopoverSpec> = {}
  const slots: Record<string, SlotSpec> = {}
  const disposing = signal()
  const ctx = {
    id: "opencode-response-bookmarks",
    CreateSignal: signal, Disposing: disposing, services,
    AddCommand(command: CommandSpec) { commands[command.id] = command },
    AddMenuItem(menu: MenuItemSpec) { menus[menu.id] = menu },
    AddPanel(panel: PanelSpec) { panels[panel.id] = panel },
    AddPopover(popover: PopoverSpec) { popovers[popover.id] = popover },
    AddSlot(slot: SlotSpec) { slots[slot.id] = slot },
  } as unknown as WindowContext
  const nav = navigation(ctx, bookmarks)
  function toastAction(label: string) {
    const action = services.Toast.Show.mock.calls.at(-1)?.[0].actions?.find(item => item.label === label)
    if (!action?.run) throw new Error("Missing toast action " + label)
    return action.run()
  }
  return { ctx, nav, services, commands, menus, panels, popovers, opened: () => open, slots, events, bookmarks, store, values,
    theme, routed, route, disposing, serverEvent, connected, read, scroll, turns, toast, toastAction }
}

export function legacyStore(h: ReturnType<typeof host>, items: unknown[],
  { directory = "/apps/bookmarks/gui", arch = "arm64", code = 0 } = {}) {
  const descriptor = { directory, manifest: directory + "/plugin.toml" }
  h.read.mockResolvedValue({ ok: true, status: 200, json: { data: descriptor } })
  const result = { ok: true, code: 0, stdout: arch + "\n", stderr: "", timedOut: false }
  h.services.Process.RunAsync.mockImplementation(async ({ program }) => program === "/usr/bin/uname"
    ? result : { ...result, ok: code === 0, code, stdout: JSON.stringify({ items }) })
}
