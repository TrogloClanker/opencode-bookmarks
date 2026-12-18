// Copied to the disposable test plugin as init.js. The native --fixture timeline
// has no HTTP API. Serve only reads of the corresponding synthetic messages.
const plugin = require("@opencode/plugin")
const { registerWindow } = require("./window")
const { sid, messages, openImport } = require("./data")

module.exports = plugin.defineWindow(ctx => {
  const server = Object.create(ctx.services.Server, {
    RequestAsync: { value: async (method, path) => {
      const data = messages.find(m => path === "/api/session/" + sid + "/message/" + m.id)
      return method === "GET" && data ? { ok: true, status: 200, json: { data } } : { ok: false, status: 404 }
    } },
  })
  const services = Object.create(ctx.services, { Server: { value: server } })
  const window = Object.create(ctx, { services: { value: services } })
  if (openImport) {
    Object.defineProperty(window, "AddCommand", { value(command) {
      if (command.id === "import") task.delay(0.35, () => command.run())
      return ctx.AddCommand(command)
    } })
  }
  registerWindow(window)
})
