// Standalone, offline OpenCode conversation. All IDs, messages and files are synthetic.
export const sid = "ses_0000000000000000bookmarks"
const projectID = "0000000000000001"
const directory = "/example/bookmarks"
const model = { providerID: "example", id: "local" }
const now = 1790000000000
const created = now - 60_000

function message(index, type, text) {
  const id = "msg_" + String(index).padStart(16, "0") + "bookmarks"
  const time = { created: created + index * 1000 }
  if (type === "user") return { id, type, time, text }
  return {
    id, type, agent: "build", model, finish: "stop", content: [{ type: "text", text }],
    time: { ...time, firstToken: time.created + 10, streamed: time.created + 200, completed: time.created + 250 },
  }
}

export function conversation(text = "All tests passed.", attachments = false) {
  const messages = [
    message(1, "user", "Check the build."),
    message(2, "assistant", "I checked the build."),
    message(3, "user", attachments ? "" : "And the tests?"),
    message(4, "assistant", text),
  ]
  if (attachments) messages[2].files = [
    { name: "notes.txt", mime: "text/plain", source: { type: "inline" }, data: "SGk=" },
  ]
  const time = { created, updated: now, idle: now, viewed: now }
  return {
    now, home: "/example", agents: ["build"], open: sid, tabs: [sid],
    projects: [{ id: projectID, canonical: directory, time }],
    sessions: [{ id: sid, projectID, agent: "build", model, title: "Test session", location: { directory }, time }],
    models: [{ id: model.id, provider: model.providerID, name: "Local", group: "Example", limit: { context: 16000 } }],
    messages: { [sid]: messages }, stream: { session: sid, events: [] },
    diffs: { git: [], branch: [], turn: [] },
  }
}

// The staged suffix remains on the server until the user commits the revert.
export function stagedRevert() {
  const fixture = conversation()
  const messages = fixture.messages[sid]
  messages[1].finish = "tool-calls"
  const visible = message(3, "assistant", "Done")
  const boundary = message(4, "user", "Check once more.")
  const hidden = message(5, "assistant", "Done")
  messages.splice(2, 2, visible, boundary, hidden)
  fixture.sessions[0].revert = { messageID: boundary.id }
  return { fixture, visible, hidden }
}
