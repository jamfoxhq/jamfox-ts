---
title: Sending commands
description: "stub.send: the kind and value it takes, the id it resolves with once the actor has handled the command, refusals, every way it rejects, jamfox.SendFailed and its sentences, the size limits, and commands sent again after a reconnect."
---

A page sends an actor a **command** with `stub.send(kind, value)`. In the samples, `say` stands
for the page's own code that shows a sentence to the player.

```js
const world = jamfox.join();
const table = world.open("table", "main");

async function throwHand(hand) {
  try {
    await table.send("Throw", { hand }); // settles once the actor has handled it
  } catch (failed) {
    if (!(failed instanceof jamfox.SendFailed)) throw failed; // a mistake in the page
    say(failed.message); // a sentence for the player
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

`send` resolves with the command's id, a number, once the game has handled the command: the actor
has run it and committed what it did. What came of it arrives as the actor's messages, not as
`send`'s result.

An actor that refuses a command has handled it, so `send` resolves for a refused command too. The
refusal arrives as a reply of kind `Refused` at the stub's `replied`, and it is the page's only sign
that the command did nothing ([Receiving messages](/receiving/#refusals)).

### The id

Ids count up from 1 in each document. A `send` that rejects with a `TypeError`, or because its
stub was closed or had ended, or its world had ended, uses no id. One refused for a limit (below)
does use one. A page that reloads starts again
at 1. A reply carries its command's id ([Receiving messages](/receiving/#replies)).

## When it rejects

| Rejects with        | When                                                                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| `TypeError`         | `kind` is not a non-empty string, or `value` is not plain data ([Values](/values/)); nothing is sent      |
| `jamfox.SendFailed` | the command is over a limit, or its kind is not text (below), and nothing is sent                         |
| `jamfox.SendFailed` | the game failed on the command: it changed nothing, and whether to try it again is the player's to choose |
| `jamfox.SendFailed` | the stub ended, or the world ended, before the command was handled, or before it was sent                 |
| `jamfox.SendFailed` | the page had closed the stub                                                                              |

A `TypeError` is a mistake in the page's code. A `jamfox.SendFailed` is something to tell the
player.

### jamfox.SendFailed

A subclass of `Error`, whose `name` is `"SendFailed"` and whose `message` is a sentence to show the
player. Tell it from other errors with `instanceof jamfox.SendFailed`.

The client writes two of the sentences itself:

- `This stub has been closed.`, for a `send` through a stub the page has closed;
- the sentence of a page outside a frame, for a `send` from a page that cannot join
  ([Joining a world](/joining/#a-page-outside-a-frame)).

After a stub or the world has ended, `send` rejects with the sentence it ended with
([Connection and endings](/connection-and-endings/)). The other sentences come from Jamfox: for a
command the game failed on, it is "the game failed on this command and did not finish it"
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

A connection that drops, or an actor too busy to take a command just now, does not fail `send`.
The command is sent again by itself, under the same id, once the stub is open again, and the game
runs it once however often it comes
([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#commands)). The client sets
no time limit of its own: a `send` waits until the command is handled, the stub or the world ends,
or the command fails.

An actor remembers the commands of only the 8 most recent pages of each player, so a command sent
again from an older page may run twice ([Limits](https://docs.jamfox.com/concepts/limits/#pages)).

## Many commands at once

A page may send without waiting for earlier commands. Each `send` settles when its own answer
comes, so they may settle in another order than they were made in. 16 of a page's commands to one
actor wait for answers at a time, and the client holds the rest, in order
([Limits](https://docs.jamfox.com/concepts/limits/#pages)).
