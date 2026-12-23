---
title: Types
description: "client.d.ts, the TypeScript declarations of the global jamfox: how a project installs them and takes them in by name, every type they declare, and how a page types its commands and an actor's payloads."
---

`client.d.ts` declares what `client.js` defines, for a page written in TypeScript or an editor that
reads declarations. They are global declarations, as the script defines a global: a page names the
types as `jamfox.World`, `jamfox.Stub` and so on, and never imports them.

## Taking them in

The declarations are the `jamfox` package, installed from the client's repository,
[jamfoxhq/jamfox-ts](https://github.com/jamfoxhq/jamfox-ts), by a release tag, as a development
dependency. Name the tag of the release this reference describes, which its menu shows, in place of
`<tag>`:

```sh
npm install --save-dev github:jamfoxhq/jamfox-ts#<tag>
```

The package holds the declarations and nothing a page loads: the page still loads the client from
`/_jamfox/client.js` ([Jamfox browser client](/#loading-it)).

A project then takes the declarations in by name, in its `tsconfig.json`:

```json
{
  "compilerOptions": {
    "types": ["jamfox"]
  }
}
```

or with a reference at the top of a file:

```ts
/// <reference types="jamfox" />

jamfox.join();
```

## In use

Every type, as a page written in TypeScript uses them. `say` stands for the page's own code that
shows a sentence to the player.

```ts
const joining: jamfox.JoinOptions = {
  joined: ({ player }) => console.log(`playing as ${player}`),
  ended: ({ message }) => say(message),
};
const world: jamfox.World = jamfox.join(joining);

const handlers: jamfox.OpenOptions = {
  on: { View: (view: jamfox.Value) => console.log(view) },
  replied: ({ id, kind, payload }) => {
    if (kind === "Refused") say(`command ${id} was refused: ${String(payload)}`);
  },
  connection: (state: jamfox.ConnectionState) => say(state === "reconnecting" ? "…" : ""),
  ended: ({ message }) => say(message),
};
const table: jamfox.Stub = world.open("table", "main", handlers);

// Resolves with the command's id, or null when it failed with a sentence for the player.
async function play(move: jamfox.Sendable): Promise<number | null> {
  try {
    return await table.send("Move", move);
  } catch (error) {
    if (!(error instanceof jamfox.SendFailed)) throw error;
    say(error.message);
    return null;
  }
}

void play({ from: "e2", to: "e4" });
```

## The declarations

- **`jamfox.join(options?: JoinOptions): World`** joins the page's world
  ([Joining a world](/joining/)).
- **`jamfox.key(value: unknown): string`** writes a key for an actor type whose keys are JSON
  ([Opening an actor](/stubs/#jamfoxkeyvalue)).
- **`class jamfox.SendFailed extends Error`**, with `name: "SendFailed"` and
  `constructor(message: string)`, is why a `send` failed ([Sending commands](/sending/#jamfoxsendfailed)).
- **`interface jamfox.World`** has `open(type: string, key: string, handlers?: OpenOptions): Stub`
  ([Opening an actor](/stubs/)).
- **`interface jamfox.Stub`** has `send(kind: string, value?: Sendable): Promise<number>` and
  `close(): void` ([Sending commands](/sending/), [stub.close](/stubs/#stubclose)).
- **`interface jamfox.JoinOptions`** has `joined?: (joined: { player: string }) => void` and
  `ended?: (ended: { message: string }) => void`.
- **`interface jamfox.OpenOptions`** has `on?: { [kind: string]: (payload: Value) => void }`,
  `replied?: (reply: { id: number; kind: string; payload: Value }) => void`,
  `connection?: (state: ConnectionState) => void` and
  `ended?: (ended: { message: string }) => void`.
- **`type jamfox.ConnectionState = "open" | "reconnecting"`**
  ([Connection and endings](/connection-and-endings/#connection)).
- **`type jamfox.Value`**, what a handler is given: `null`, `boolean`, `number`, `string`,
  `Uint8Array`, `Value[]`, `{ [member: string]: Value }` or `Map<Value, Value>`
  ([Values](/values/#what-a-handler-gets)).
- **`type jamfox.Sendable`**, what `send` takes: `null`, `undefined`, `boolean`, `number`, `bigint`,
  `string`, `Uint8Array`, `readonly Sendable[]` or `{ readonly [member: string]: Sendable }`
  ([Values](/values/#what-send-takes)).

The types check the shape of what a page passes, not every rule: a type or key of the wrong form, a
`BigInt` beyond 64 bits, or data nested too deep type-checks, and fails when the code runs.

## A command's own type

`Sendable`'s objects have an index signature, so a value whose type is an `interface`, or an
instance of a class, is not a `Sendable` to TypeScript. Declare a command's payload with `type`,
which is:

```ts
type Move = { from: string; to: string; promote?: string };

const world = jamfox.join();
const match = world.open("match", "main");

function move(next: Move): Promise<number> {
  return match.send("Move", next);
}

void move({ from: "e2", to: "e4" });
```

## A payload's own type

The client does not know what an actor sends, so a handler's payload is a `jamfox.Value`. A page
that knows the shape gives it a type of its own. The client checks no shape, so check what matters
before trusting it:

```ts
interface Seat {
  score: number;
  thrown: boolean;
}
interface View {
  you: number | null;
  seats: Seat[];
}

function isView(value: jamfox.Value): value is jamfox.Value & View {
  return value !== null && typeof value === "object" && "seats" in value && "you" in value;
}

const world = jamfox.join();
world.open("table", "main", {
  on: {
    View: (payload) => {
      if (!isView(payload)) return;
      say(payload.seats.map((seat) => seat.score).join(" to "));
    },
  },
});
```
