---
title: Connection and endings
description: "A stub's connection handler: the open and reconnecting states, the 3-second wait before reconnecting is said, and when neither is said; what ends a stub or the whole world, the sentences each gives, and what happens to commands still waiting."
---

A stub tells the page how its connection is through `connection`, and that it is gone for good
through its `ended`. The world's `ended` says that the whole game is over for the page. In the
samples, `say` stands for the page's own code that shows a sentence to the player.

```js
const world = jamfox.join({
  ended: ({ message }) => say(message), // the whole game, for good
});
const table = world.open("table", "main", {
  connection: (state) => say(state === "reconnecting" ? "Reconnecting…" : ""),
  ended: ({ message }) => say(message), // this actor, for good
});
```

## connection

`connection` is called with one of two states, and never with the same one twice in a row:

| State          | Given when                                                                     |
| -------------- | ------------------------------------------------------------------------------ |
| `open`         | the server has taken the stub, the first time or again                         |
| `reconnecting` | the stub has been down for 3 seconds and has not been taken again in that time |

A stub that goes down and is taken again within 3 seconds says nothing at all, so a short blip
shows nothing to the player. The first state is usually `open`, but a stub that cannot be taken at
first says `reconnecting` once it has waited 3 seconds.

A stub is down while the player's connection is, and while the server has closed it for now,
because its actor is too busy to take a command or its code cannot start
([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#connecting)). The client
opens it again by itself, after a wait; the page does nothing. An actor that restarts, or moves to
another server, does not take the stub down.

`reconnecting` is no sign that an actor is broken. The server takes a stub to an actor whose code
fails to start, closes it for now at each failure, and takes it again about a second later, so the
stub is down for less than 3 seconds each time and `connection` says `open` once and then nothing.
Its commands wait, and their `send`s do not settle, until the actor starts.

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
