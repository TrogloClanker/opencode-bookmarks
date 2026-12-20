import { describe, expect, it, vi } from "vitest"
import { bookmark, latest, original, previewHint, readMessage, resolveTurn, type Source } from "../src/messages"
import { readBackup } from "../src/import"
import { library, promptBookmark, sample, session } from "./fixtures"

const active = session()
const first: TurnSummary = { id: "m1", messageId: "m1", role: "assistant", text: "One\n\nTwo", timestamp: 1, completed: true, steps: 2 }
const answer = (id: string, text: string) => ({ id, type: "assistant", content: [{type: "text", text}], time: {created: 1} })
const prompt = { id: "p", type: "user", text: "Why?", time: {created: 0} }
const server = (request: ReturnType<typeof vi.fn>) => ({ RequestAsync: request, EncodeUri: encodeURIComponent } as unknown as ServerService)
const page = (data: Source[], next?: string) => ({ ok: true, json: { data, cursor: { next } } })

describe("Native source resolution", () => {
  it("finds the last text part, ignoring tools and blank text, and copies original whitespace", () => {
    const source = { ...answer("m", "text"), content: [{type:"text",text:"A"}, {type:"tool"},
      {type:"text",text:"  Answer\n  body  "}, {type:"text",text:" "}] }
    const item = bookmark(source, active)!
    expect(item.partID).toBe("m:text:1")
    expect(item.preview).toBe("Answer body")
    expect(original(source, item)).toBe("  Answer\n  body  ")
    expect(original({...source,id:"other"}, item)).toBeUndefined()
  })
  it("keeps attachment-only prompts without copying the attachment name", () => {
    const p = {...prompt,text:"", files:[{name:"notes.pdf"}]}
    const item = bookmark(p,active)!
    expect(item.preview).toBe("notes.pdf")
    expect(original(p,item)).toBe("")
  })
  it.each(["tool","synthetic","compaction","assistant"])("skips non-text %s", type => {
    expect(bookmark({ id:"a", type, time:{created:1} }, active)).toBeUndefined()
  })
  it("skips streaming and empty assistant turns and can return an attachment prompt", () => {
    const user = {...first, role:"user" as const, text:""}
    const turns = [first, user, {...first,completed:false}, {...first,text:" "}]
    expect(latest(turns,"response")).toBe(first)
    expect(latest(turns,"prompt")).toBe(user)
    expect(latest([], "prompt")).toBeUndefined()
  })
  it("finds a multi-step reply across pages and compaction without mixing turns", async () => {
    const req = vi.fn().mockResolvedValueOnce(page([answer("later","later"),prompt,answer("m2","Two")],"a+b"))
      .mockResolvedValueOnce(page([{id:"c",type:"compaction"},answer("m1","One")]))
    const result = await resolveTurn(server(req),active,first,()=>true)
    expect(result).toMatchObject({messageID:"m2",anchorID:"m1",partID:"m2:text:0",preview:"Two"})
    expect(req.mock.calls[1][1]).toContain("cursor=a%2Bb")
    expect(previewHint([result!], first)).toBe(false)
    expect(previewHint([{...result!,anchorID:undefined}],first)).toBe(true)
    expect(previewHint([{...result!,anchorID:undefined, preview:"Something else"}],first)).toBe(false)
    expect(previewHint([{...result!,anchorID:undefined, preview:"…"}],first)).toBe(false)
  })
  it("stops a repeated cursor and discards results when switching sessions", async () => {
    const req = vi.fn().mockResolvedValue(page([answer("later","wrong")],"same"))
    expect(await resolveTurn(server(req),active,first,()=>true)).toBeUndefined()
    expect(req).toHaveBeenCalledTimes(2)
    expect(await resolveTurn(server(req),active,first,()=>false)).toBeUndefined()
    expect(req).toHaveBeenCalledTimes(2)
  })
  it("requires the requested anchor and role before saving", async () => {
    const req = vi.fn().mockResolvedValue({ok:true,json:{data:prompt}})
    expect(await resolveTurn(server(req),active,{...first,steps:1,messageId:"p"},()=>true)).toBeUndefined()
    const result = await resolveTurn(server(req),active,{...first,role:"user",messageId:"p"},()=>true)
    expect(result).toMatchObject({partID:"p",kind:"prompt",server:active.serverId})
  })
  it.each([
    [404,{_tag:"SessionNotFoundError",sessionID:"s"},"session"],
    [404,{_tag:"MessageNotFoundError",sessionID:"s",messageID:"m"},"message"],
    [403,{_tag:"SessionNotFoundError",sessionID:"s"},"unknown"],
    [404,{_tag:"MessageNotFoundError",sessionID:"s",messageID:"wrong"},"unknown"],
    [404,{_tag:"SessionNotFoundError",sessionID:"other"},"unknown"],
    [404,{},"unknown"],[0,null,"unknown"],
  ])("interprets HTTP %s with %j as %s", async (status,json,expected) => {
    const req=vi.fn().mockResolvedValue({ok:false,status,json})
    expect((await readMessage(server(req),"remote","s","m")).status).toBe(expected)
    expect(req.mock.calls[0][3].server).toBe("remote")
  })
})

describe("Legacy import", () => {
  const backup = (items: unknown[]) => JSON.stringify({format:"opencode-response-bookmarks",version:1,items})
  it("maps only the built-in server, preserves metadata and never overwrites newer edits", () => {
    const {bookmarks} = library()
    const record = {...sample,pinned:true,manualPosition:3,color:"green",title:"Custom"}
    const remote = {...sample,server:"remote"}
    const saved = readBackup(backup([record,promptBookmark,record,remote]))
    expect(bookmarks.restore(saved)).toBe(3)
    expect(bookmarks.forSession(session(sample.sessionID,"local"))).toContainEqual({...record,server:"local"})
    expect(bookmarks.items).toContainEqual(remote)
    bookmarks.rename(JSON.stringify(["local",sample.sessionID,sample.partID]),"New title")
    expect(bookmarks.restore(saved)).toBe(0)
    expect(bookmarks.items.some(b=>b.title==="New title")).toBe(true)
  })
  it.each([{...sample,kind:"unknown"},{...sample,partID:"invalid"},{...sample,pinned:2},
    {...sample,preview:null},{...sample,color:"lime"}])("rejects malformed entries before merging", bad => {
    expect(()=>readBackup(backup([sample,bad]))).toThrow()
  })
  it("retains all 51 sessions", () => {
    const {bookmarks} = library()
    bookmarks.restore(readBackup(backup(Array.from({length:51},(_,i)=>({...sample,sessionID:"s"+i})))))
    expect(bookmarks.forSession(session("s0","local"))).toHaveLength(1)
    expect(bookmarks.forSession(session("s50","local"))).toHaveLength(1)
  })
})
