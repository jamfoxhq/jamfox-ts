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
  joined: ({ player, profile }) => console.log(`playing as ${profile.handle}, ${player}`),
  ended: ({ message }) => say(message),
};
const world: jamfox.World = jamfox.join(joining);

const handlers: jamfox.OpenOptions = {
  on: { View: (view: jamfox.Value) => console.log(view) },
  connection: (state: jamfox.ConnectionState, why?: { code: string; message: string }) =>
    say(state === "reconnecting" ? (why?.message ?? "…") : ""),
  ended: ({ message }) => say(message),
};
const table: jamfox.Stub = world.open("table", "main", handlers);

// Whether the actor took the move: false when the game refused it, or it did not run.
async function play(move: jamfox.Sendable): Promise<boolean> {
  try {
    await table.send("Move", move);
    return true;
  } catch (error) {
    if (error instanceof jamfox.Refused) say(error.reason);
    else if (error instanceof jamfox.SendFailed) say(error.message);
    else throw error;
    return false;
  }
}

void play({ from: "e2", to: "e4" });
```

## The declarations

- **`jamfox.join(options?: JoinOptions): World`** joins the page's world
  ([Joining a world](/joining/)).
- **`jamfox.key(value: unknown): string`** writes a key for an actor type whose keys are JSON
  ([Opening an actor](/stubs/#jamfoxkeyvalue)).
- **`class jamfox.Refused extends Error`**, with `name: "Refused"`, `reason: any` and
  `constructor(reason: Value)`, is why a `send` failed when the game's code refused the command
  ([Sending commands](/sending/#jamfoxrefused)).
- **`class jamfox.SendFailed extends Error`**, with `name: "SendFailed"` and
  `constructor(message: string)`, is why a `send` failed otherwise
  ([Sending commands](/sending/#jamfoxsendfailed)).
- **`interface jamfox.World`** has `open(type: string, key: string, handlers?: OpenOptions): Stub`
  ([Opening an actor](/stubs/)).
- **`interface jamfox.Stub`** has `send(kind: string, value?: Sendable): Promise<void>` and
  `close(): void` ([Sending commands](/sending/), [stub.close](/stubs/#stubclose)).
- **`interface jamfox.JoinOptions`** has
  `joined?: (joined: { player: string; profile: Profile }) => void` and
  `ended?: (ended: { message: string }) => void`.
- **`interface jamfox.Profile`** has `handle: string`, the player's handle; more members may be
  added ([Joining a world](/joining/#joined)).
- **`interface jamfox.OpenOptions`** has `on?: { [kind: string]: (payload: any) => void }`,
  `connection?: (state: ConnectionState, why?: { code: string; message: string }) => void` and
  `ended?: (ended: { message: string }) => void`. A payload is typed `any`, and so is a
  refusal's `reason`; each is a `Value` when the code runs ([below](#a-payloads-own-type)).
- **`type jamfox.ConnectionState = "open" | "reconnecting"`**
  ([Connection and endings](/connection-and-endings/#connection)).
- **`type jamfox.Value`**, what a handler is given when the code runs: `null`, `boolean`, `number`, `string`,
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

function move(next: Move): Promise<void> {
  return match.send("Move", next);
}

void move({ from: "e2", to: "e4" });
```

## A payload's own type

The client cannot know which shape an actor sends; the page does. So a handler's payload, and a
refusal's reason, is typed `any`, and a handler takes it as the type the page expects, with no
cast. In TypeScript, the handler names the type of its parameter:

```ts
type Seat = { score: number; thrown: boolean };
type View = { you: number | null; seats: Seat[] };

const world = jamfox.join();
world.open("table", "main", {
  on: {
    View: (view: View) => say(view.seats.map((seat) => seat.score).join(" to ")),
  },
});
```

In JavaScript, a handler may take its payload apart in its parameters, as the starter game's page
does:

```js
const world = jamfox.join();

// What the table sent this player: `you` is their seat, or null while they watch.
function draw({ you, seats }) {
  const shown = seats.map((seat) => seat.score).join(" to ");
  say(you === null ? `Watching: ${shown}` : `Scores: ${shown}`);
}

world.open("table", "main", { on: { View: draw } });
```

Nothing checks that the actor sent that shape: a handler that names the wrong type type-checks, and
meets what the actor did send when the code runs ([Values](/values/#what-a-handler-gets)). The
rest is still checked: the options `join` and `open` take, that each handler is a function of one
payload, the `connection` states and `why`, `ended`'s message, and what `send` takes and resolves
with.
