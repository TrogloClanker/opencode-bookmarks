// Copied to the disposable test plugin as init.js. Only the offline fixture
// needs a simulated local server. Live tests keep Desktop's own services.
const plugin = require("@opencode/plugin")
const { registerWindow } = require("./window")
const { sid, messages, openImport, saved } = require("./data")

module.exports = plugin.defineWindow(ctx => {
  const server = messages ? Object.create(ctx.services.Server, {
    IsLocal: { value: () => true },
    RequestAsync: { value: async (method, path) => {
      if (method === "GET" && path === "/api/session/" + sid + "/message?limit=80&order=desc")
        return { ok: true, status: 200, json: { data: messages.slice().reverse() } }
      const data = messages.find(m => path === "/api/session/" + sid + "/message/" + m.id)
      return method === "GET" && data ? { ok: true, status: 200, json: { data } } : { ok: false, status: 404 }
    } },
  }) : ctx.services.Server
  const services = Object.create(ctx.services, { Server: { value: server } })
  const window = Object.create(ctx, { services: { value: services } })
  if (saved) {
    ctx.services.Store.Value("bookmarks", { items: [] }).Set({ items: [{
      server: ctx.services.Sessions.Routed().serverId, sessionID: sid, sessionTitle: "Test session",
      kind: "response", messageID: saved.id, partID: saved.id + ":text:0", title: "Later response",
      preview: saved.content[0].text, messageCreatedAt: saved.time.created, savedAt: saved.time.completed,
    }] })
  }
  if (openImport) {
    Object.defineProperty(window, "AddCommand", { value(command) {
      if (command.id === "import") task.delay(0.35, () => command.run())
      return ctx.AddCommand(command)
    } })
  }
  const library = registerWindow(window)
  if (openImport) require("./import").registerImport(window, library)
})
