---
title: Receiving messages
description: "How an actor's messages reach a stub's on handlers by kind, every kind alike, what is dropped without a warning, and why no message answers a command."
---

An actor sends a page **messages**, each a kind and a payload, and each goes to the stub's `on`, by
its kind. In the samples, `say` and `draw` stand for the page's own code: showing a sentence, and
drawing what the actor sent.

```js
const world = jamfox.join();

const table = world.open("table", "main", {
  on: {
    View: draw, // every View the actor sends this player
    Chat: chatted, // every Chat, to this player or to everyone
  },
});

function chatted(chat) {
  say(`${chat.from}: ${chat.text}`);
}
```

## on

`on` maps each kind to its handler, which is called with the message's payload, decoded into plain
values ([Values](/values/)). Every kind is handled alike: `Refused` is a kind like any other.
Any kind an actor picks is safe: the client looks a kind up only among `on`'s own members, so a
kind named like a member every object inherits, such as `toString` or `constructor`, reaches no
handler unless `on` has a member of its own of that name.
Handlers are called one at a time, in the order the messages arrive, and an actor's messages reach
a page in the order it sent them
([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#messages-to-players)).

These are dropped without a warning:

- a message of a kind that `on` has no handler for. A kind spelt one way in the actor and another
  in the page shows as nothing at all, so check that each kind is spelt as the actor's code spells
  it;
- a message to a stub the page has closed, or that has ended, or whose world has ended.

A message whose payload does not decode ([Values](/values/#what-a-handler-gets)) is skipped, and its
handler is not called, with a line on the console:
`jamfox: a <kind> message does not decode, so it was skipped:` and the reason.

Nothing replays a message the page missed. An actor sends a player everything their page shows
each time they arrive, so the first message after opening a stub, or after a reconnect, is usually
the whole view ([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#connecting)).

## No message answers a command

What came of a command the page sent is the outcome of its `send`: it resolves once the actor has
taken the command, and rejects with a `jamfox.Refused`, carrying the game's reason, when the game
refused it ([Sending commands](/sending/)). A message an actor sends as it handles a command is a
message like any other, and goes to `on` by its kind.
