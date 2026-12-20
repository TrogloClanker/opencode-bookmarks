import { setImmediate as settle } from "node:timers/promises"
import { expect, it } from "vitest"
import { keyOf } from "../src/bookmarks"
import { synchronize } from "../src/sync"
import { host } from "./host"
import { promptBookmark, sample } from "./fixtures"

const gone = { ok:false, status:404, json:{_tag:"MessageNotFoundError",sessionID:sample.sessionID,messageID:sample.messageID} }

it("routes rename and delete by server and session, even across windows", () => {
  const remote={...sample,server:"other"}
  const h=host([sample,remote])
  synchronize(h.ctx,h.bookmarks)
  expect(h.services.Server.OnEvent).toHaveBeenCalledWith("session.",{server:"*"})
  const event={serverId:"other",data:{sessionID:sample.sessionID,title:"New"}}
  h.serverEvent.Fire({...event,type:"session.renamed"})
  expect(h.bookmarks.items).toEqual([sample,{...remote,sessionTitle:"New"}])
  h.serverEvent.Fire({...event,type:"session.deleted"})
  expect(h.bookmarks.items).toEqual([sample])
})

it("defers cleanup until an authoritative response after reconnect", async () => {
  const h=host()
  synchronize(h.ctx,h.bookmarks)
  await settle()
  expect(h.bookmarks.items).toEqual([sample])
  h.read.mockResolvedValue(gone)
  h.connected.Fire(true)
  await settle()
  expect(h.bookmarks.items).toEqual([])
})

it("does not remove a staged revert or entries from another server", async () => {
  const remote={...sample,server:"other"}
  const h=host([sample,remote])
  synchronize(h.ctx,h.bookmarks)
  const data={sessionID:sample.sessionID}
  const before=h.read.mock.calls.length
  h.serverEvent.Fire({type:"session.revert.staged",data,serverId:"other"})
  expect(h.read.mock.calls.length).toBe(before)
  h.read.mockResolvedValue(gone)
  h.serverEvent.Fire({type:"session.revert.committed",data,serverId:"other"})
  await settle()
  expect(h.bookmarks.items).toEqual([sample])
})

const committed = { type: "session.revert.committed", serverId: sample.server, data: { sessionID: sample.sessionID } }
const present = { ok: true, json: { data: { id: sample.messageID } } }

it("rechecks a message once when several reverts arrive during an older read", async () => {
  const h = host()
  h.read.mockResolvedValueOnce(present).mockResolvedValue(gone)
  synchronize(h.ctx, h.bookmarks)
  h.serverEvent.Fire(committed)
  h.serverEvent.Fire(committed)
  expect(h.read).toHaveBeenCalledTimes(1)
  await settle()
  expect(h.read).toHaveBeenCalledTimes(2)
  expect(h.bookmarks.items).toEqual([])
})

it("checks each message once per pass across text parts and pending Undo records", async () => {
  const part = { ...sample, partID: sample.messageID + ":text:1" }
  const h = host([sample, part])
  h.bookmarks.remove(keyOf(part))
  h.read.mockResolvedValue(gone)
  synchronize(h.ctx, h.bookmarks)
  await settle()
  h.events[0].actions[0].run()
  expect(h.read).toHaveBeenCalledTimes(1)
  expect(h.bookmarks.candidates()).toEqual([])
})

it("stops a queued session scan after an ID-matched session deletion", async () => {
  const remote = { ...sample, server: "other" }
  const h = host([sample, promptBookmark, remote])
  h.read.mockResolvedValue({ ok: false, status: 404, json: {
    _tag: "SessionNotFoundError", sessionID: sample.sessionID,
  } })
  synchronize(h.ctx, h.bookmarks)
  h.serverEvent.Fire(committed)
  await settle()
  expect(h.read).toHaveBeenCalledTimes(1)
  expect(h.bookmarks.items).toEqual([remote])
})

it.each(["dispose", "delete"])("cancels the active and queued passes on %s", async action => {
  const h = host([sample, promptBookmark])
  h.read.mockResolvedValue(gone)
  synchronize(h.ctx, h.bookmarks)
  h.serverEvent.Fire(committed)
  if (action === "dispose") h.disposing.Fire()
  else h.serverEvent.Fire({ ...committed, type: "session.deleted" })
  await settle()
  expect(h.read).toHaveBeenCalledTimes(1)
  expect(h.bookmarks.items).toEqual(action === "dispose" ? [sample, promptBookmark] : [])
})

it("preserves an unconfirmed bookmark and still checks a queued reconnect", async () => {
  const h = host()
  h.read.mockResolvedValueOnce({ ok: false, status: 404, json: {} }).mockResolvedValue(present)
  synchronize(h.ctx, h.bookmarks)
  h.connected.Fire(true)
  await settle()
  expect(h.read).toHaveBeenCalledTimes(2)
  expect(h.bookmarks.items).toEqual([sample])
})

it("keeps an ambiguous 404 but still cleans up a later confirmed deletion", async () => {
  const h = host([promptBookmark, sample])
  h.read.mockResolvedValueOnce({ ok: false, status: 404, json: {} }).mockResolvedValue(gone)
  synchronize(h.ctx, h.bookmarks)
  await settle()
  expect(h.read).toHaveBeenCalledTimes(2)
  expect(h.bookmarks.items).toEqual([promptBookmark])
})

it.each([0, 429, 503])("backs off on server-wide failure %s", async status => {
  const h = host([promptBookmark, sample])
  h.read.mockResolvedValue({ ok: false, status })
  synchronize(h.ctx, h.bookmarks)
  await settle()
  expect(h.read).toHaveBeenCalledOnce()
  expect(h.bookmarks.items).toHaveLength(2)
})
