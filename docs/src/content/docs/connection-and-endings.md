---
title: Connection and endings
description: "A stub's connection handler: the open and reconnecting states, the why that comes with an actor that cannot run, the 3-second wait before reconnecting is said, and when neither is said; what ends a stub or the whole world, the sentences each gives, and what happens to commands still waiting."
---

A stub tells the page how its connection is through `connection`, and that it is gone for good
through its `ended`. The world's `ended` says that the whole game is over for the page. In the
samples, `say` stands for the page's own code that shows a sentence to the player.

```js
const world = jamfox.join({
  ended: ({ message }) => say(message), // the whole game, for good
});
const table = world.open("table", "main", {
  connection: (state, why) =>
    say(state === "reconnecting" ? (why?.message ?? "Reconnecting…") : ""),
  ended: ({ message }) => say(message), // this actor, for good
});
```

## connection

`connection` is called with one of two states, and with a second argument, `why`, when the
trouble is the actor's ([below](#an-actor-that-cannot-run)). It is never called twice in a row with
the same state and the same `why`:

| State          | Given when                                                                     |
| -------------- | ------------------------------------------------------------------------------ |
| `open`         | the server has taken the stub, the first time or again                         |
| `reconnecting` | the stub has been down for 3 seconds and has not been taken again in that time |

A stub that goes down and is taken again within 3 seconds says nothing at all, so a short blip
shows nothing to the player. The first state is usually `open`, but a stub that cannot be taken at
first says `reconnecting` once it has waited 3 seconds.

A stub is down while the player's connection is, while the server has closed it for now, because
its actor is too busy to take a command, and while its actor cannot run
([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#connecting)). The client
opens it again by itself, after a wait; the page does nothing. An actor that restarts, or moves to
another server, does not take the stub down.

### An actor that cannot run

When an actor's code fails to start, the server keeps the stub, says that the actor cannot run
just now, and says so again once it runs. The stub is down meanwhile: after 3 seconds,
`connection` is called with `reconnecting` and `why`, an object `{ code, message }`. Another `why`
is reported at once, and the same one again is not. Once the actor runs, `connection` says `open`.

| Member    | What it is                                                                                 |
| --------- | ------------------------------------------------------------------------------------------ |
| `code`    | a fixed string saying which trouble it is: `"cannot-start"`, the actor's code cannot start |
| `message` | the server's sentence, such as "this actor cannot run just now", to show the player        |

More codes may be added. A page treats a code it does not know as it treats `"cannot-start"`: the
stub is down for a trouble of the actor's, and the `message` says what to show.

```js
const world = jamfox.join();
const table = world.open("table", "main", {
  connection: (state, why) => {
    if (state === "open") say("");
    else if (why === undefined) say("Reconnecting…");
    else say(why.message); // whatever its code
  },
});
```

The stub's commands wait meanwhile, and their `send`s settle once the actor has run them. Once the
actor's start has failed ten times in a row, they reject with a `SendFailed` whose `message` says
the game cannot run just now, and each command sent after that rejects the same way at the actor's
next failed start. The stub stays open through it, and once the actor runs, its commands run
again. If the actor is given up instead, the stub ends, and every command still waiting rejects
([below](#a-stubs-end)).

A stub down for the player's connection, or for an actor that is only busy, is given no `why`.

When a stub is open again, the commands still waiting are sent again
([Sending commands](/sending/#connections-that-drop)). Nothing the page missed is replayed: if it
missed messages, the actor hears the player arrive again, and sends what its code sends a player
who arrives ([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#connecting)).

`connection` is not called after the stub has ended, after the page has closed it, or after the
world has ended.

## A stub's end

A stub's `ended` is called once, with `{ message }`, a sentence saying why, when the stub is gone
for good. The guide gives these sentences:

| Why                                                           | Sentence                         |
| ------------------------------------------------------------- | -------------------------------- |
| the game has no actor type of that name                       | "this game has no such actor"    |
| the actor has ended                                           | "this actor has ended"           |
| the world holds as many actors as it may, and this one is new | "this world has too many actors" |

([Limits](https://docs.jamfox.com/concepts/limits/), and
[Actors and worlds](https://docs.jamfox.com/concepts/actors-and-worlds/#how-an-actor-ends).)

After it:

- none of the stub's handlers is called again;
- every command still waiting on the stub rejects with a `jamfox.SendFailed` carrying this
  sentence, and so does every later `send` through it;
- the stub no longer counts toward the page's 16 ([Opening an actor](/stubs/#how-many-stubs));
- `open` of the same actor asks afresh, with the options given then: for an actor that ended, it
  reaches the new actor made under its key, and none of the ended stub's commands is sent to it
  ([Opening an actor](/stubs/#opening-the-same-actor-again)).

A stub the page closes does not end: its `ended` is not called ([Opening an actor](/stubs/#stubclose)).

## The world's end

The world's `ended`, from `jamfox.join`, is called once, with `{ message }`, a sentence for the
player, when the game is over for this page for good. One cause is the player opening the same
world in another tab: the first tab's game ends, saying "this game is being played in another tab
now, and only one of them can be"
([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#connecting)). A page
outside a frame ends at once ([Joining a world](/joining/#a-page-outside-a-frame)).

After it:

- no handler of the world or of any stub is called again; the stubs' own `ended` handlers are not
  called;
- every command still waiting rejects with a `jamfox.SendFailed` carrying this sentence, and so
  does every `send` after;
- `join` cannot be called again ([Joining a world](/joining/#join-once)).
