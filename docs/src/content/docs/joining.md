---
title: Joining a world
description: "jamfox.join: the options it takes, the World it returns, what joined (the player's id and profile) and the world's ended receive and when, why joined can run again, why a page joins once, and what a page outside a frame or after a reload gets."
---

A page joins its world once, as it loads, with `jamfox.join`. The world it returns opens stubs to
the world's actors ([Opening an actor](/stubs/)). In the samples, `say` stands for the page's own
code that shows a sentence to the player.

```js
let me = null;

const world = jamfox.join({
  // the id of the player this page plays as, and their profile
  joined: ({ player, profile }) => {
    me = player;
    say(`Playing as ${profile.handle}`);
  },
  ended: ({ message }) => say(message), // the game is over for this page, for good
});
```

## jamfox.join(options)

`options` is an object of two handlers. Both are optional, and so is `options`.

| Option   | Called with                                     | When                                                                                |
| -------- | ----------------------------------------------- | ----------------------------------------------------------------------------------- |
| `joined` | `{ player, profile }`, a string and a `Profile` | the page has been told which player it plays as, and possibly again on reconnecting |
| `ended`  | `{ message }`, a sentence                       | the world has ended for this page, for good                                         |

It returns a `World`: a frozen object whose one method is `open`.

`join` throws, and joins nothing:

- a `TypeError` for an option other than `joined` and `ended`, naming it:
  ``jamfox: join takes no `joind`; it takes joined and ended``. A page written for a client with
  other options fails as it loads, rather than waiting for a handler that is never called;
- a `TypeError` for a `joined` or `ended` that is given and is not a function;
- an `Error` when the page has called `join` already:
  `jamfox: this page has joined its world already; join once, as it loads`.

No handler is called while `join` runs, or before the code that called it has finished running. So
a page can open its stubs after `join` returns without missing anything.

## joined

`joined` is called with `{ player, profile }`.

`player` is the id of the player this page plays as. It is the id the world's actors know this
player by, so the page can find its own player in what an actor sends. A player's id is 1 to 64 of
`A-Z`, `a-z`, `0-9`, `-` and `_`, and never changes; treat it as opaque
([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#what-an-actor-knows-about-a-player)).
Under `jamfox serve` it is the name in the address, `?player=alice`, which must be of that form: a
page opened with any other ends, saying `a player is 1 to 64 of A-Z, a-z, 0-9, '-' and '_'`.

`profile` is what the player shows of themselves, a `jamfox.Profile`, the same profile the game's
actors are told when the player connects. Today it has one member, `handle`: the player's public
name on Jamfox, 1 to 40 bytes, each a lowercase ASCII letter, a digit or a hyphen, the first a
letter or a digit. A player may change their handle, so a page shows it but finds the player by
their id. More members may be added. Under `jamfox serve`, the handle is the player's id unless
`jamfox serve --players` gives them another.

`joined` is called before any message from an actor reaches the page, and it can be called again.
The page learns its player's profile as it was when its connection to the world was made. The
profile does not change while that connection lasts: a player who changes their handle keeps the
old one in a game they are playing. When the connection is made again, `joined` can be called again,
with the same `player` and the profile as it is then, before anything the new connection brings from
an actor. That happens when the profile has changed since the page was last told; each actor the
page holds a stub to hears the player arrive again, with the new profile, too
([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#connecting)). A handler
does not rely on the profile being different from the last. Other handlers can run before `joined`,
or without it ever running: a stub that cannot be taken at first says `reconnecting`, and a page
whose player may not play hears the world's `ended` and never `joined`; so a `connection` or
`ended` handler does not count on knowing the player. A `joined` handler shows what it is given,
and does nothing that must happen only once: a timer it starts there is started again, so start one
as the page loads, beside `join`. Opening a stub there is safe, since opening a stub the page holds
gives it back as it is ([Opening the same actor again](/stubs/#opening-the-same-actor-again)).

That is all the page learns about its own player, and it learns nothing of the others: to show
their handles, the actor sends them
([Writing the page](https://docs.jamfox.com/guides/writing-the-page/#showing-who-is-who)).

## ended

The world's `ended` is called once, with `{ message }`, a sentence to show the player, when the
world has ended for this page for good. After it:

- no other handler of the world or of any of its stubs is called, not even a stub's own `ended`;
- every command still waiting for an answer rejects with a `jamfox.SendFailed` whose message is
  this sentence, and so does every `send` after;
- `open` still returns stubs, which send nothing, and whose `send` rejects with this sentence.

[Connection and endings](/connection-and-endings/#the-worlds-end) says what ends a world.

## Join once

`join` takes every handler at once, and a page joins once, as it loads. Call it at the top of the
page's script, not after an `await`. A second `join` throws, even after the world has ended.

## A page outside a frame

A game's page runs in a frame inside the page that plays it, which holds its connection
([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#the-sandboxed-frame)). The
client never reaches a server itself: it relays everything through that page, by `postMessage`
over a `MessagePort` it hands the page as it asks to join. A page that is not in a frame, such as one opened at its own address, cannot join. `join` still
returns a world, sends nothing, never calls `joined`, and calls `ended` with this sentence:

> This is a game's page, which plays inside the page that holds its connection: open the game from
> its link, or under jamfox serve, from its address.

A page in some other frame than the one that plays it asks that frame to join, and waits. If
nothing answers, no handler is ever called.

## Reloading and other pages

Each document joins for itself. A page that reloads, or goes to another of the game's pages, is a
new document, whose client knows nothing of the last one's stubs or commands, nor of what came of
them ([Sending commands](/sending/)). When a document goes away for good,
the client tells the page around it that it is leaving. A document the browser keeps to show again
when the player goes back does not say it is leaving.
