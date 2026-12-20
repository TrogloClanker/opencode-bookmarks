import { describe, expect, it } from "vitest"
import { bindings, registerActions } from "../src/actions"
import { host, turn } from "./host"
import { sample } from "./fixtures"

function setup(version?: string) {
  const h=host([])
  if (version !== undefined) h.services.App.Version = version
  h.turns.mockReturnValue([{...turn("prompt"),role:"user"},turn("reply")])
  const ui = {
    row: (props: UiBoxProps, [child]: unknown[]) =>
      props.role === "button" ? { ...props, icon: child } : { ...props, child },
    icon: (name: string, props: UiIconProps) => ({ name, ...props }),
  } as unknown as UiLibrary
  registerActions(h.ctx,ui,h.bookmarks,h.nav)
  const footer = (messageId = "reply", dark = true) => h.slots["bookmark-response"].render({ dark } as View, {
    sessionId: sample.sessionID, messageId, completed: true,
  }) as unknown as UiBoxProps & { child: UiBoxProps & { icon: UiIconProps & { name: string } } }
  return { ...h, footer }
}

describe("Native registration", () => {
  it("uses the established platform chords", () => {
    expect(bindings(true)).toEqual({toggle:"ctrl+mod+k",response:"ctrl+mod+j",prompt:"ctrl+mod+h",previous:"ctrl+mod+up",next:"ctrl+mod+down"})
    expect(bindings(false)).toEqual({toggle:"ctrl+shift+k",response:"ctrl+shift+j",prompt:"ctrl+shift+h",previous:"ctrl+shift+pageup",next:"ctrl+shift+pagedown"})
  })
  it("hides the panel without closing the tab and reopens when hidden", () => {
    const h=setup()
    expect(h.menus["open-bookmarks"].menu).toBe("session.panel")
    h.commands.toggle.run()
    expect(h.services.Layout.HidePanel).toHaveBeenCalledWith("bookmarks")
    h.services.Layout.PanelState.mockReturnValue("selected")
    h.commands.toggle.run()
    expect(h.services.Layout.OpenPanel).toHaveBeenCalledWith("bookmarks")
  })
  it("declines a shortcut when the host owns a dialog", () => {
    const h=setup()
    h.services.Dialog.AnyOpen.mockReturnValue(true)
    expect(h.commands["latest-response"].run()).toBe(false)
    expect(h.read).not.toHaveBeenCalled()
  })
  it("shows exactly one prompt action, updates it after a shortcut and honors Undo", async () => {
    const h=setup()
    const m={sessionId:sample.sessionID,messageId:"prompt",role:"user",text:"why"}
    const visible=()=>Object.values(h.menus).filter(x=>x.menu==="session.message" && x.when?.(m.messageId,m)).map(x=>x.title)
    expect(visible()).toEqual(["Bookmark prompt"])
    h.read.mockResolvedValue({ok:true,json:{data:{id:"prompt",type:"user",text:"why",time:{created:5}}}})
    await h.commands["latest-prompt"].run()
    expect(visible()).toEqual(["Remove bookmark"])
    h.events[0].actions[0].run()
    expect(visible()).toEqual(["Bookmark prompt"])
  })
  it("positions only older responses above the footer by the height of Copy and its gap", () => {
    const h = setup()
    h.turns.mockReturnValue([turn("old"), { ...turn("prompt"), role: "user" }, turn("reply")])
    expect(h.footer("old").child.pin).toEqual({ left: -24, top: -24 })
    expect(h.footer("prompt")).toBeNull()
    expect(h.footer().child.pin).toEqual({ left: -24, top: -38 })
  })
  it("keeps prompts in the message menu without adding a button to the preceding reply", () => {
    const h = setup()
    const prompt = { sessionId: sample.sessionID, messageId: "prompt", role: "user", text: "Why?" }
    h.turns.mockReturnValue([turn("old"), { ...turn("prompt"), role: "user" }, turn("reply")])
    const footers = Object.values(h.slots).filter(slot => slot.at === "session.message.footer")
    expect(footers.map(slot => slot.id)).toEqual(["bookmark-response"])
    expect(h.footer("old").child.label).toBe("Bookmark response")
    expect(h.menus["bookmark-prompt"].when!(prompt.messageId, prompt)).toBe(true)
  })
  it.each([
    ["Prose.\n", -38],
    ["```js\nx()\n```\n", -25],
    ["~~~\nx()\n~~~", -25],
    ["> ```\n> x\n> ```", -41],
    ["Result\n\n```ts\nfoo()", -41],
    ["~~~ts\n# inside code", -41],
    ["```ts\nfoo()\n```\n\nDone.", -38],
    ["| A | B |\n|---|---|\n| 1 | 2 |", -41],
    ["Text\n\n---", -41],
    ["![chart](chart.png)", -41],
    ["# Heading", -37],
    ["#123 is a reference", -38],
    ["## Heading", -38],
    ["### Heading", -39],
    ["#### Heading", -39],
    ["##### Heading", -39],
    ["###### Heading", -39],
    ["Prose.\n\n## Final thoughts\n", -38],
  ] as const)("aligns the last response button with Copy for %j", (text, top) => {
    const h = setup()
    h.turns.mockReturnValue([{ ...turn("reply"), text }])
    expect(h.footer().child).toMatchObject({
      pin: { left: -24, top }, w: 20, h: 20, role: "button", focusable: true,
    })
    h.services.Layout.Narrow.mockReturnValue(true)
    expect(h.footer().child).toMatchObject({
      pin: { left: -16, top }, w: 14, h: 20, icon: { size: 14 }, focusable: true,
    })
  })
  it.each(["2.6.0", "2.6.1", "2.6.5", "2.6.123", "2.6.10+20610"])("uses the same H1 spacing across 2.6.x on %s", version => {
    const h = setup(version)
    const text = "Summary.\n\n# Final thoughts\n\n"
    h.turns.mockReturnValue([{ ...turn("old"), text }, { ...turn("reply"), text }])
    expect(h.footer("old").child.pin?.top).toBe(-24)
    expect(h.footer().child.pin?.top).toBe(-37)
  })
  it.each(["2.6.2", "2.6.5", "2.6.123"])("keeps the bookmark beside Copy on %s when a session shrinks and expands", version => {
    const h = setup(version)
    h.turns.mockReturnValue([turn("old"), { ...turn("prompt"), role: "user" }, turn("reply")])
    for (const narrow of [false, true, false]) {
      h.services.Layout.Narrow.mockReturnValue(narrow)
      const left = narrow ? -16 : -24
      const w = narrow ? 14 : 20
      for (const [id, top] of [["old", -24], ["reply", -38]] as const) {
        expect(h.footer(id)).toMatchObject({
          h: 0, child: { key: "bookmark-" + id, w, h: 20, pin: { left, top } },
        })
      }
    }
  })
  it.each([
    ["2.6.5", true, "rtl"],
    ["2.6.123", false, "rtl"],
    ["2.5.9", true, "ltr"],
    ["2.7.0", false, "ltr"],
    ["2.60.1", true, "ltr"],
    ["12.6.5", false, "ltr"],
    ["2.6.", false, "ltr"],
    ["unknown", true, "ltr"],
  ] as const)("keeps the normal footer on %s with narrow=%s and direction=%s", (version, narrow, direction) => {
    const h = setup(version)
    h.services.Layout.Narrow.mockReturnValue(narrow)
    h.services.I18n.Direction.mockReturnValue(direction)
    expect(h.footer().child).toMatchObject({
      w: 24, h: 24, pin: undefined, icon: { name: "bookmark", size: 16 }, label: "Bookmark response",
    })
  })
  it("keeps older and latest response buttons visible without hovering", () => {
    const h = setup()
    h.turns.mockReturnValue([turn("old"), { ...turn("prompt"), role: "user" }, turn("reply")])
    for (const id of ["old", "reply"]) {
      const row = h.footer(id)
      expect(row.hoverGroup).not.toBe(true)
      expect(row.child.revealOnHover).not.toBe(true)
      expect(row.child.icon.revealOnHover).not.toBe(true)
      expect(row.child).toMatchObject({ focusable: true, icon: { name: "bookmark" } })
    }
  })
  it.each([[true, 0.75], [false, 0.85]] as const)(
    "dims only the outline and highlights it on button hover or focus (dark %s)", (dark, opacity) => {
      const { child } = setup().footer("reply", dark)
      expect(child.opacity).toBeUndefined()
      expect(child.hoverGroup).toBe(true)
      expect(child.icon).toMatchObject({ name: "bookmark", color: "icon-weak", opacity, hoverGroupColor: "icon-strong" })
    },
  )
  it.each([false, true])("keeps the icon visible through save, removal and Undo (narrow %s)", async narrow => {
    const h = setup()
    h.services.Layout.Narrow.mockReturnValue(narrow)
    const button = () => {
      const row = h.footer()
      expect(row.revealOnHover).not.toBe(true)
      expect(row.child.revealOnHover).not.toBe(true)
      return row.child
    }
    const outline = { name: "bookmark", opacity: 0.75, hoverGroupColor: "icon-strong" }
    expect(button()).toMatchObject({ hoverGroup: true, icon: outline, label: "Bookmark response" })
    h.read.mockResolvedValue({ok:true,json:{data:{id:"reply",type:"assistant",content:[{type:"text",text:"reply"}],time:{created:4}}}})
    await h.commands["latest-response"].run()
    expect(button()).toMatchObject({ icon: { name: "bookmark-filled" }, label: "Remove response bookmark" })
    expect(button().icon.opacity ?? 1).toBe(1)
    expect(button().icon.hoverGroupColor).toBeUndefined()
    await button().onPress!({kind:"press"})
    expect(h.bookmarks.items).toHaveLength(0)
    expect(button().icon).toMatchObject(outline)
    h.events.at(-1)!.actions[0].run()
    expect(button().icon.name).toBe("bookmark-filled")
    expect(button().icon.opacity ?? 1).toBe(1)
  })
  it("avoids a second save while a response is still being fetched", async () => {
    const h=setup()
    await Promise.all([h.commands["latest-response"].run(),h.commands["latest-response"].run()])
    expect(h.read).toHaveBeenCalledTimes(1)
    expect(h.bookmarks.items).toEqual([])
  })
  it("keeps a concurrent save of the same part while fetching the latest response", async () => {
    const h = setup()
    h.read.mockResolvedValue({ ok: true, json: { data: {
      id: "reply", type: "assistant", time: { created: 4 }, content: [{ type: "text", text: "reply" }],
    } } })
    const request = h.commands["latest-response"].run()
    const other = { ...sample, messageID: "reply", partID: "reply:text:0", title: "Other window" }
    h.bookmarks.add(other)
    await request
    expect(h.bookmarks.items).toEqual([other])
    expect(h.events).toHaveLength(0)
  })
  it("rejects a stale quick save when the session changes", async () => {
    const h=setup()
    h.read.mockResolvedValue({ok:true,json:{data:{id:"prompt",type:"user",text:"q",time:{created:5}}}})
    const task=h.commands["latest-prompt"].run()
    h.route.Fire()
    await task
    expect(h.bookmarks.items).toEqual([])
  })
  it("indexes turns once per timeline revision, including repeated footer renders", () => {
    const h = setup()
    let inspected = 0
    const earlier = Array.from({ length: 300 }, (_, i) => ({
      ...turn(String(i)), get messageId() { inspected++; return String(i) },
    }))
    h.turns.mockReturnValue([...earlier, turn("reply")])
    for (let i = 0; i < 10; i++) h.footer()
    expect(inspected).toBe(300)
    h.turns.mockReturnValue([turn("new")])
    h.services.Timeline.Changed.Fire()
    expect(h.footer()).toBeNull()
    expect(h.footer("new").child.label).toBe("Bookmark response")
    expect(h.turns).toHaveBeenCalledTimes(2)
  })

  const answer = (id: string, text = "Done") => ({
    id, type: "assistant", time: { created: 3 }, content: [{ type: "text", text }],
  })
  const reply = { ok: true, json: { data: answer("reply") } }
  const event = { serverId: sample.server, data: { sessionID: sample.sessionID } }

  it("doesn't remove the hidden response with an identical preview after a staged revert", async () => {
    const h = setup()
    const hidden = { ...sample, preview: "Done", messageCreatedAt: 50 }
    h.bookmarks.add(hidden)
    h.serverEvent.Fire({ ...event, type: "session.revert.staged" })
    h.turns.mockReturnValue([{ ...turn("reply"), text: "Checking…\n\nDone", steps: 2 }])
    h.read.mockResolvedValue({ ok: true, json: { data: [answer("final"), answer("reply", "Checking…")] } })
    expect(h.footer().child.label).not.toBe("Remove response bookmark")
    await h.commands["latest-response"].run()
    expect(h.bookmarks.items).toEqual([expect.objectContaining({ messageID: "final", anchorID: "reply" }), hidden])
    await h.commands["latest-response"].run()
    expect(h.bookmarks.items).toEqual([hidden])
    expect(h.read).toHaveBeenCalledOnce()
  })

  it("only removes an unanchored legacy bookmark after confirming the final part", async () => {
    const h = setup()
    const legacy = { ...sample, preview: "Done" }
    h.bookmarks.add(legacy)
    h.turns.mockReturnValue([{ ...turn("reply"), text: "Checking…\n\nDone", steps: 2 }])
    await h.commands["latest-response"].run()
    expect(h.bookmarks.items).toEqual([legacy])
    h.read.mockResolvedValue({ ok: true, json: { data: [answer(sample.messageID), answer("reply")] } })
    await h.commands["latest-response"].run()
    expect(h.bookmarks.items).toEqual([])
  })

  it.each(["session.deleted", "session.revert.committed"])("cancels a pending save on %s", async type => {
    const h = setup()
    h.read.mockResolvedValue(reply)
    const task = h.commands["latest-response"].run()
    h.serverEvent.Fire({ ...event, type })
    await task
    expect(h.bookmarks.items).toEqual([])
    expect(h.services.Toast.Error).not.toHaveBeenCalled()
  })

  it("lets a returning session retry immediately, ignoring the previous request's cleanup", async () => {
    const h = setup()
    let finish!: () => void
    h.read.mockResolvedValueOnce(reply).mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve(reply)
    }))
    const save = () => h.commands["latest-response"].run()
    const original = save()
    h.routed.id = "other"
    h.route.Fire()
    h.routed.id = sample.sessionID
    h.route.Fire()
    const retry = save()
    await original
    expect(h.bookmarks.items).toEqual([])
    h.serverEvent.Fire({ ...event, type: "session.deleted", serverId: "another" })
    await save()
    expect(h.read).toHaveBeenCalledTimes(2)
    finish()
    await retry
    expect(h.bookmarks.items[0].messageID).toBe("reply")
  })
  it("does not offer actions for undelivered prompts or unfinished footers", () => {
    const h=setup()
    const m={sessionId:sample.sessionID,messageId:"unsent",role:"user",text:"why"}
    expect(h.menus["bookmark-prompt"].when!("unsent",m)).toBe(false)
    expect(h.slots["bookmark-response"].render({} as View,{...m,completed:false})).toBeNull()
  })
})
