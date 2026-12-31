// A game's page written in JavaScript, as `tsc --checkJs` checks one against client.d.ts: what a
// page writes, with no type written anywhere, type-checks, and what is wrong still fails: each line
// after a `@ts-expect-error` must fail to type-check, or the check fails. It is type-checked, never
// run. types.ts does the same for a page written in TypeScript.

/// <reference path="../client.d.ts" />

const world = jamfox.join({
  joined: ({ player, profile }) => say(`${profile.handle} (${player})`),
  ended: ({ message }) => say(message),
});

const table = world.open("table", "main", {
  // A handler declared elsewhere, which destructures its payload.
  on: { View: draw },
  connection: (state, why) =>
    say(state === "reconnecting" ? (why?.message ?? "Reconnecting…") : ""),
  ended: ({ message }) => say(message),
});

async function send(kind, payload) {
  try {
    await table.send(kind, payload);
  } catch (failed) {
    if (failed instanceof jamfox.Refused) say(failed.reason);
    else say(failed.message);
  }
}

function draw({ you, seats, last }) {
  say(you === null ? "watching" : `${seats.length} seats, ${last ? "a round played" : "none yet"}`);
}

function say(message) {
  console.log(message);
}

void send("Throw", { hand: "Rock" });

// What must still fail.

world.open("table", "main", {
  // @ts-expect-error an option open does not take
  reply: () => {},
});

world.open("table", "main", {
  // @ts-expect-error a handler that is not a function
  on: { View: "draw" },
});

world.open("table", "main", {
  // @ts-expect-error no such state
  connection: (state) => state === "closed",
});

world.open("table", "main", {
  // @ts-expect-error what came of a command is its send's outcome: there is no `replied`
  replied: () => {},
});

// @ts-expect-error a stub has no `post`
table.post("Throw", { hand: "Rock" });

// @ts-expect-error a Date is not plain data
void table.send("Throw", new Date());
