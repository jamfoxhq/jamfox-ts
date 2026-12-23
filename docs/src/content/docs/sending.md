---
title: Sending commands
description: "stub.send: the kind and value it takes, how it resolves once the actor has taken the command, the game's refusals as jamfox.Refused with their reason, every other way it rejects as jamfox.SendFailed and its sentences, the size limits, and commands sent again after a reconnect."
---

A page sends an actor a **command** with `stub.send(kind, value)`. In the samples, `say` stands
for the page's own code that shows a sentence to the player.

```js
const world = jamfox.join();
const table = world.open("table", "main");

async function throwHand(hand) {
  try {
    await table.send("Throw", { hand }); // resolves once the actor has taken it
  } catch (failed) {
    if (failed instanceof jamfox.Refused) {
      say(failed.reason); // the game said no, and why
    } else if (failed instanceof jamfox.SendFailed) {
      say(failed.message); // it did not run, and why
    } else {
      throw failed; // a mistake in the page
    }
  }
}
```

## stub.send(kind, value)

- `kind` is a non-empty string: the command's name, which the Rust SDK turns into a variant of the
  actor type's command enum
  ([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#commands)).
- `value` is the command's payload, plain data ([Values](/values/)). Left out, or `undefined`, it is
  sent as `null`.

It returns a promise. Every problem is a rejection, never a throw, the `TypeError`s included.

## What it resolves with

`send` resolves, with nothing, once the actor has taken the command: its code has run it and
committed what it did. What came of it arrives as the actor's messages, not as `send`'s result.

A command the game's code refused does not resolve: its `send` rejects with a `jamfox.Refused`
carrying the reason ([below](#jamfoxrefused)). So the outcome of `send` is the whole of what the
page learns of a command, and the actor's messages are what it learns of the game.

## When it rejects

| Rejects with        | When                                                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `TypeError`         | `kind` is not a non-empty string, or `value` is not plain data ([Values](/values/)); nothing is sent                               |
| `jamfox.Refused`    | the game's own code refused the command, with a reason; it changed nothing                                                         |
| `jamfox.SendFailed` | the command is over a limit, or its kind is not text (below), and nothing is sent                                                  |
| `jamfox.SendFailed` | the game could not read the command, such as a kind it has no command for, or a payload of the wrong shape                         |
| `jamfox.SendFailed` | the game failed on the command: it changed nothing, and whether to try it again is the player's to choose                          |
| `jamfox.SendFailed` | the actor, its stub or the world ended before the command was taken, or before it was sent                                         |
| `jamfox.SendFailed` | the page had closed the stub, or closed it while the client still held the command, unsent ([Opening an actor](/stubs/#stubclose)) |

A `TypeError` is a mistake in the page's code. A `jamfox.Refused` and a `jamfox.SendFailed` are
something to tell the player: the first is the game's answer, and the second says that the command
did not run, and why.

A `send` whose promise nothing awaits or catches is an unhandled rejection when the command is
refused or fails, and the browser reports it on the console, as for any promise. Catch it where the
page sends, as the sample above does, to show the player why.

### jamfox.Refused

A subclass of `Error`, whose `name` is `"Refused"`. Its `reason` is the value the game's code
refused the command with, decoded as a message's payload is
([Values](/values/#what-a-handler-gets)): usually a string, to show the player, or an object for a struct, though it can be any value, `null`
among them for a unit struct or `()`. A reason whose bytes do not decode, from an actor written
some other way than with the Rust SDK, is those bytes, a `Uint8Array`.

Its `message` is the reason when the reason is a string, and `The game refused this command.`
otherwise, so that a page that shows every rejection's `message` shows a refusal's sentence too.
Tell it from other errors with `instanceof jamfox.Refused`. It is not a `jamfox.SendFailed`, nor is
a `jamfox.SendFailed` a `Refused`.

```js
const world = jamfox.join();
const auction = world.open("auction", "main");

async function bid(amount) {
  try {
    await auction.send("Bid", { amount });
  } catch (error) {
    if (!(error instanceof jamfox.Refused)) throw error;
    // A game whose reasons are structs: here, `{ highest: 12 }`.
    say(`Bid more than ${error.reason.highest}.`);
  }
}
```

A message of kind `Refused` is a message like any other, and reaches `on.Refused`
([Receiving messages](/receiving/)).

### jamfox.SendFailed

A subclass of `Error`, whose `name` is `"SendFailed"` and whose `message` is a sentence to show the
player. Tell it from other errors with `instanceof jamfox.SendFailed`.

The client writes two of the sentences itself:

- `This stub has been closed.`, for a `send` through a stub the page has closed, and for one still
  held by the client, unsent, when the page closed its stub;
- the sentence of a page outside a frame, for a `send` from a page that cannot join
  ([Joining a world](/joining/#a-page-outside-a-frame)).

After a stub or the world has ended, `send` rejects with the sentence it ended with
([Connection and endings](/connection-and-endings/)). The other sentences come from Jamfox: for a
command the game failed on, it is "the game failed on this command and did not finish it"; for one
the game could not read, it begins "the game could not read this command"; and for one that waited
for an actor that ended before it ran, it begins "this actor has ended"
([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#commands)). Show the
sentences; do not match on their words.

### Limits

A command whose kind is over 256 bytes, or whose payload, encoded, is over 64 KiB, is refused at
once and never sent: `send` rejects with a `jamfox.SendFailed`
([Limits](https://docs.jamfox.com/concepts/limits/#messages-and-commands)). The kind counts in
UTF-8 bytes and the payload in MessagePack's bytes ([Values](/values/)). The sentences are
`A command's kind is at most 256 bytes.` and `A command's payload is at most 64 KiB.`

A kind holding half of a surrogate pair, such as `"\uD800"` alone, is refused the same way, with
`A command's kind must be text.`

## Connections that drop

A connection that drops, an actor too busy to take a command just now, or one that cannot run just
now, does not fail `send`. The command is sent again by itself, as the same command, once the stub
is open again, and the game runs it once however often it comes
([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#commands)). It settles with
what came of it: a command the game refused before the connection dropped rejects with the same
`jamfox.Refused` and reason when it is answered again. The client sets no time limit of its own: a
`send` waits until the command is taken, refused or failed, or the stub or the world ends.

An actor remembers the commands of only the 8 most recent pages of each player, so a command sent
again from an older page may run twice ([Limits](https://docs.jamfox.com/concepts/limits/#pages)).

## Many commands at once

A page may send without waiting for earlier commands. Each `send` settles when its own answer
comes, so they may settle in another order than they were made in. 16 of a page's commands to one
actor wait for answers at a time, and the client holds the rest, in order
([Limits](https://docs.jamfox.com/concepts/limits/#pages)).
