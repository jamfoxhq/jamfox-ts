// What the game's page the tests drive does with client.js: whatever a test evaluates in it, with
// helpers that note everything the client tells the page, in order, for the test to read back.
// What Playwright would not carry back as it is, a Uint8Array and a Map, is noted as an object
// naming the type, with the bytes or the entries it holds.

globalThis.seen = [];

// Notes that `what` happened to `from`, the world or a stub the test named, with `detail`.
globalThis.note = (from, what, detail) => {
  seen.push(detail === undefined ? { from, what } : { from, what, detail: carried(detail) });
};

function carried(value) {
  if (value instanceof Uint8Array) return { Uint8Array: Array.from(value) };
  if (value instanceof Map) return { Map: [...value].map((entry) => entry.map(carried)) };
  if (Array.isArray(value)) return value.map(carried);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([name, member]) => [name, carried(member)]),
    );
  }
  return value;
}

// Joins, noting what the world says as "world".
globalThis.joinNoting = () =>
  jamfox.join({
    joined: ({ player }) => note("world", "joined", player),
    ended: ({ message }) => note("world", "ended", message),
  });

// The handlers for a stub the test calls `name`, noting everything it is told: each kind in
// `kinds` as itself, and Mark always, which a test says to know that what it said before has
// arrived; and a connection's state, with its `why` when one comes.
globalThis.noting = (name, kinds = []) => ({
  on: Object.fromEntries(
    [...kinds, "Mark"].map((kind) => [kind, (payload) => note(name, kind, payload)]),
  ),
  connection: (...told) => note(name, "connection", told.length > 1 ? told : told[0]),
  ended: ({ message }) => note(name, "ended", message),
});

// Sends through `stub`, which the test calls `name`, noting what `send` came to: "sent" with what
// it resolved with, or "failed" with the error's name and message, which of the client's classes
// it is, and a Refused's reason. Returns at once, so that a test can say what the outer half
// answers.
globalThis.sending = (name, stub, kind, value) => {
  stub.send(kind, value).then(
    (resolved) => note(name, "sent", resolved === undefined ? "nothing" : resolved),
    (error) =>
      note(name, "failed", {
        name: error.name,
        message: error.message,
        sendFailed: error instanceof jamfox.SendFailed,
        refused: error instanceof jamfox.Refused,
        ...(error instanceof jamfox.Refused && { reason: error.reason }),
      }),
  );
};
