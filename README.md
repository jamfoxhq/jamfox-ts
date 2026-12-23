# The Jamfox browser client

The sources of the client's reference are in [`docs/`](docs). The reference is not online yet, so
this README is the client's documentation.

A Jamfox game's pages run in the player's browser and reach the game's actors, which run on the
server, through one script, [`client.js`](client.js). Jamfox serves it at `/_jamfox/client.js`, the
same under `jamfox serve` and in production, so nothing is installed and a page loads it like this:

```html
<script src="/_jamfox/client.js"></script>
<script src="game.js"></script>
```

```js
const world = jamfox.join({
  joined: ({ player }) => (me = player), // who this page plays as, before anything else
  ended: ({ message }) => stay(message), // for good
});
const table = world.open("table", "main", {
  // a stub to the world's actor of type `table`
  on: { Scene: (scene) => draw(scene) }, // the actor's message kinds
  connection: (state, why) =>
    say(state === "reconnecting" ? (why?.message ?? "reconnecting…") : ""),
  ended: ({ message }) => stay(message), // for good, with a sentence saying why
});
table
  .send("Roll", { dice: "2d6" }) // resolves once the actor has taken it
  .catch((failed) => say(failed.message)); // the game's reason, or why it did not run
```

`client.js` is a classic script that defines `jamfox`. Load it with a plain script tag, whether the
game's own scripts are classic or modules. The actors are written with the Rust SDK,
[`jamfox-rs`](https://github.com/jamfoxhq/jamfox-rs).

For TypeScript, [`client.d.ts`](client.d.ts) declares the global `jamfox` ([Types](#types)). The
package holding it is `jamfox`, installed from this repository by tag:

```sh
npm install --save-dev github:jamfoxhq/jamfox-ts#v0.2.0
```

## The sandbox

A game's page never reaches a server itself. It runs in a frame sandboxed with `allow-scripts`
alone, so its origin is opaque and it has no cookies, no storage and no access to the page around
it. That outer page holds the connection to the world and whatever proves who the player is, and
relays everything by `postMessage` over a `MessagePort` the game's document hands it as it joins.
The outer page is jamfox.com's `/play/<id>` for a player and `jamfox serve`'s `/` for a developer,
so a game is tried in the same sandbox it is played in.

Consequences for a game author, which
[Players and pages](https://docs.jamfox.com/concepts/players-and-pages.md) in the Jamfox guide sets
out in full:

- A page that nothing frames ends at once, saying so.
- Reading `document.cookie`, `localStorage`, `sessionStorage` or `caches`, or calling
  `indexedDB.open`, throws a `SecurityError`. Keep what must last in an actor, and guard any library
  that touches storage with `try`/`catch`.
- A sandboxed page cannot submit a form, and a form's `submit` handler never runs, so send from a
  button's click or another event.
- Dialogs return at once: `alert` does nothing, `confirm` returns `false` and `prompt` returns
  `null`. Draw dialogs in the page.
- Key presses reach the page only once the player has clicked in it, so a game played from the
  keyboard asks for a click first.
- A page may be written as modules. Any origin may read a game's files, so the page can import its
  own modules, `fetch` its own files and stream its own WebAssembly.
- A worker cannot be started from one of the page's files, such as `new Worker("worker.js")`, which
  throws a `SecurityError`, because the file's origin is not the frame's. Fetch the worker's script
  and start a classic worker from a Blob URL of it, or bundle its code into the page's script. A
  module worker from a Blob URL does not start either.
- A page's files are served under a path that is not the same under `jamfox serve` and on Jamfox,
  so load them by relative paths. Load only those and `client.js`: loading from other sites is not
  blocked today, and nothing promises that it will keep working.

## `join` and `open`

A page joins its world once, as it loads, and reaches the world's actors through stubs it opens.
`join({ joined, ended })` answers the world; a second `join` throws. `world.open(type, key, { on,
connection, ended })` answers a stub to the world's actor of type `type` with key `key`,
`actor/<type>.<key>` on the wire: opening it makes or wakes the actor, which hears the player
arrive. A type is named as `jamfox.toml` names it, 1 to 40 of `a-z`, `0-9` and `-`, starting with a
letter or a digit, and any other is a `TypeError`. A key is a string of 1 to 64 of `A-Z`, `a-z`,
`0-9`, `-` and `_`, as an actor sent it the page or as its type writes it: `"7"`, or `jamfox.key([4, 7])` for an actor type that writes its keys
as JSON, which writes an object's members in the order the page wrote them, which must be the
order of the Rust struct's fields. It throws a `TypeError` on a number that is not a safe integer,
one beyond 2^53 or with a fraction, at any depth, and on an object with a member named by a whole
number, such as `"0"`, since JavaScript puts those first whatever order they were written in. Opening a stub the page holds gives back the one held, its handlers unchanged.
`stub.close()` closes it, and the actor hears the player leave; a command it had sent settles with
what came of it, and one the client still held, unsent, rejects with a `SendFailed`. A later `open`
of that actor makes a new stub with new handlers. A page holds at most 16
stubs at once, as the servers bound it, and a seventeenth `open` throws.

Each takes every handler at once, because a handler added after an `await` could miss what came
first. The outer page's answers arrive after `join` returns, `joined` first, with who the page plays
as. An option either does not take is a `TypeError` naming it, so a page written for an older
client fails as it loads rather than silently missing events.

Payloads are MessagePack both ways, as the Rust SDK writes and reads them, and the client holds
its own codec for it. A message's payload is decoded into plain values before its handler sees it,
and `send` encodes its value (`null` when there is none):

- **What `send` takes:** plain data, meaning objects (made with `{}` or with no prototype), arrays,
  strings, numbers, booleans, `null`, `Uint8Array`s, which are bytes, and `BigInt`s that 64 bits
  hold. A member that is `undefined` is left out, and an element that is `undefined` is `null`, as
  JSON writes them. Anything else, such as a `Date`, a `Map` or a class instance, makes `send` reject
  with a `TypeError` and send nothing. A safe integer, from -(2^53 - 1) to 2^53 - 1, is written as
  an integer, and any other number as a float, NaN, the infinities and larger whole numbers
  included, so an exact 64-bit integer is sent as a `BigInt`.
- **What a handler gets,** and a refusal's reason: the same kinds of value. An integer beyond 2^53
  is the nearest double, so a game that needs an exact 64-bit value sends it as a string. Bytes are
  a `Uint8Array`. A map is an object when its keys are all strings or numbers, a number becoming its
  text, and a `Map` otherwise. A message that does not decode, such as one holding a MessagePack extension, which no
  jamfox SDK writes, is skipped with a line on the console.

Any kind an actor picks is safe.

## Messages

Every message an actor sends goes to its stub's `on[kind]`, whatever its kind, `Refused` among
them, and a message of a kind `on` has no handler for is dropped without a warning, so check that
each kind is spelt as the actor spells it. A message from an actor the page holds no stub to is
passed over. No message answers a command: what came of a command is the outcome of its `send`.

## `send`

`stub.send` resolves, with nothing, once the actor has taken the command: its code ran the command
and committed what it did. What comes of it arrives as the actor's messages. Otherwise it rejects,
with one of two classes, siblings that each extend `Error`:

- **`jamfox.Refused`**, when the game's own code refused the command. Its `reason` is the value the
  game gave, decoded as a message's payload is: usually a string, to show the player, or an object
  for a struct, though it can be any value (`null` for a unit struct or `()`). A reason that does
  not decode, from an actor that keeps to no SDK, is its bytes, a `Uint8Array`. Its `message` is the
  reason when that is a string, and `The game refused this command.` otherwise. The command changed
  nothing.
- **`jamfox.SendFailed`**, whose message is a sentence, for everything else that stops a command:
  one over a limit (below); one the game could not read, such as a kind it has no command for; one
  the game failed on; one still waiting when the actor, its stub or the game ends; and one sent
  through a stub the page has closed, or still held by the client, unsent, when the page closed its
  stub. The game did not finish such a command, and whether to try it again is the player's to
  choose.

```js
async function bid(amount) {
  try {
    await table.send("Bid", { amount });
  } catch (error) {
    // A Refused: the game said no, and why. A SendFailed: it did not run, and why.
    say(error instanceof jamfox.Refused ? error.reason : error.message);
  }
}
```

A page that sends without awaiting or catching sees each refusal or failure as an unhandled
rejection on the console, as with any promise; catch it, as above, to show it.

A socket that closes, or an actor too busy for the command just now or unable to run, does not
fail it: a command still without an answer is sent again, as the same command and before any newer
one, each time its stub is open again, on the same socket or the next. The game runs each once,
however often it comes, and `send` settles with what came of it, a refusal and its reason
included. If the game had taken it already, what the game sent as it did is not sent again: the
page catches up as on any reconnect, from what the game sends on the connect. A command sent while
there is no socket, or while its stub waits to be opened again, waits for as long as the game
lasts. An actor remembers only the eight pages of each player it most recently took commands from,
so a page that comes back after eight others of its player have had commands taken may have one it
sends again run twice.

A command that failed changed nothing, and sent nothing: a game commits part way only in a timer's
handler ([_Work in parts_](https://github.com/jamfoxhq/jamfox-rs#work-in-parts) in the Rust SDK).

These are refused at once, and never sent:

| Part    | Limit                   |
| ------- | ----------------------- |
| kind    | text, at most 256 bytes |
| payload | at most 64 KiB          |

The client keeps at most 16 of a stub's commands on the wire, and holds the rest itself, in order,
until answers come. The server has as many waiting at each actor, and a page that sends more is
held until that actor answers one of them. Each command is answered as soon as its actor has taken,
refused or failed it, so `send`s may settle in another order than they were made in.

## `connection` and `ended`

A stub's `connection` is called with one of two states, and a second argument, `why`, when the
trouble is the actor's. It is never called twice in a row with the same state and the same `why`:

| State          | Given when                                                                                                                                                |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `open`         | the server has taken the stub, first or again                                                                                                             |
| `reconnecting` | 3 s after the stub went down, its socket closing, the server closing the stub for now, or its actor unable to run, if it has not been taken again by then |

Neither is said once the stub has ended, the page has closed it, or the game is over. A blip is
usually put right within the 3 s, so it says nothing at all. A stub is down while its socket is,
and while it waits to be opened again after the server closed it for now, saying `closed`: the
client opens it again by itself, after a second, doubling up to thirty, jittered, and back to a
second once its actor is heard. A server that
restarts, or an actor that moves to another, takes neither down: the page sees only a wait for its
answers.

When the actor's code cannot start, the server keeps the stub and says that the actor cannot run
just now, and again when it runs. The stub is down meanwhile, and `connection` says `reconnecting`
with `why`, an object `{ code, message }`, and `open` once the actor runs. Its `code` is a fixed
string saying which trouble it is, `"cannot-start"` today. More codes may be added, so a page treats
a code it does not know as it treats `"cannot-start"`. Its `message` is the server's sentence, such
as "this actor cannot run just now", to show the player. The stub's commands wait. Once the actor's
start has failed ten times in a row, they reject with a `SendFailed` saying the game cannot run just
now, and so does each command sent after that at the actor's next failed start, while the stub stays
open and works again once the actor runs. If the actor is given up instead, the stub ends, and they
reject. A stub down for the network, or for an actor that is only busy, is given no `why`.

A stub's `ended` is for good, and its `message` is a sentence saying why: the game has no such
actor, the actor has ended, or the world has too many actors to make it. The world's `ended` is for
good too, and its `message` is a sentence for the player. It comes from the server when it closes
the connection for good, for example when another tab takes the player. It comes from the outer page
when the player signed out, someone else signed in in the same browser, the world is gone, or the
page's address names nobody. Every command still waiting, and every `send` after, rejects with that
sentence. A game's page that loads again in the same frame is told the same at once and opens
nothing, so a tab whose game was taken does not take it back by reloading.

## Types

[`client.d.ts`](client.d.ts) declares what `client.js` gives a page, `jamfox.join`, `world.open`,
`stub.send` and `stub.close`, `jamfox.Refused` and `jamfox.SendFailed`, `jamfox.key`, the
handlers' options and the `connection` states, for a game written in TypeScript or an editor that
reads declarations. It
declares the global `jamfox` the script defines, so a project takes it in by name rather than by
`import`: `"types": ["jamfox"]` in its `tsconfig.json`, or `/// <reference types="jamfox" />` at the
top of a file.

## Licence

Licensed under either of the [Apache License, Version 2.0](LICENSE-APACHE) or the
[MIT licence](LICENSE-MIT), at your option.
