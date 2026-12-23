---
title: Receiving messages
description: "How an actor's messages reach a stub's on handlers by kind, what is dropped without a warning, how a reply to one of this page's commands reaches replied with its id, and what a Refused reply holds."
---

An actor sends a page **messages**, each a kind and a payload. A message that answers one of this
page's commands is a **reply**, and goes to the stub's `replied`; every other message goes to the
stub's `on`, by its kind. In the samples, `say` and `draw` stand for the page's own code: showing a
sentence, and drawing what the actor sent.

```js
const world = jamfox.join();

const table = world.open("table", "main", {
  on: {
    View: draw, // every View the actor sends this player
    Chat: chatted, // every Chat, to this player or to everyone
  },
  replied: ({ id, kind, payload }) => {
    if (kind === "Refused") say(payload); // why command `id` did nothing
  },
});

function chatted(chat) {
  say(`${chat.from}: ${chat.text}`);
}
```

## on

`on` maps each kind to its handler, which is called with the message's payload, decoded into plain
values ([Values](/values/)). Handlers are called one at a time, in the order the messages arrive,
and an actor's messages reach a page in the order it sent them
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

## Replies

A reply is a message that carries the meta of a command this document sent, which the actor echoes
in what it sends in answer to that command. A command's meta is eight bytes: a tag the document
picked at random as it loaded, then the command's id, each four bytes, big-endian.

`replied` is called with `{ id, kind, payload }`:

- `id` is the command's id, the number its `send` resolves with ([Sending commands](/sending/#the-id));
- `kind` is the reply's kind, such as `Refused`;
- `payload` is the reply's payload, decoded into plain values; for a `Refused`, the reason (below).
  When it does not decode, `payload` is the bytes as they came, a `Uint8Array`, so a reply always
  reaches `replied`.

The client hands a reply to `replied` as it arrives, and settles the command's `send` when the
answer to the command arrives, which is separate. They usually come in that order, the `send`
first, but do not rely on either order: match a reply to its command by `id`.

- A reply to a stub with no `replied` is dropped. It never goes to `on`.
- A reply goes to the stub the page holds to its actor when it arrives. After the page has closed a
  stub and opened the actor again, a reply to a command sent through the old stub reaches the new
  stub's `replied`.
- A reply to a command an earlier document sent, before the page reloaded, carries another tag. It
  is not this document's reply, so it goes to `on` by its kind, as any other message does.

## Refusals

An actor built with the Rust SDK refuses a command with a reply of kind `Refused`. Its `payload` is
the reason the actor's code gave: usually a string, to show the player, or an object for a struct,
though it can be any value, `null` among them. The refused command changed nothing, and its `send`
resolves all the same ([Sending commands](/sending/#what-it-resolves-with)).

A `Refused` that is not this document's reply, such as one to a command sent before a reload, goes
to `on.Refused` when `on` has one, with the reason as its payload.

A `Refused` whose payload holds no reason as the Rust SDK writes one, from an actor written some
other way, reaches `replied` as its bytes, and as a message is skipped with a line on the console.
