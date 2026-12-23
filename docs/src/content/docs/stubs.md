---
title: Opening an actor
description: "world.open: an actor's type and key and the rules the client checks, jamfox.key for keys written as JSON, the four handlers a stub takes, opening the same actor twice, the 16 stubs a page holds, and stub.close."
---

A page reaches an actor through a **stub**, which `world.open` opens to the world's actor of a type
and a key. Opening it makes the actor if nothing had, and the actor hears the player arrive
([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#connecting)). In the
samples, `say` and `draw` stand for the page's own code: showing a sentence, and drawing what the
actor sent.

```js
const world = jamfox.join({ ended: ({ message }) => say(message) });

const table = world.open("table", "main", {
  on: { View: draw }, // the actor's messages, by kind
  replied: ({ kind, payload }) => {
    if (kind === "Refused") say(payload); // the actor refused one of this page's commands
  },
  connection: (state) => say(state === "reconnecting" ? "Reconnecting…" : ""),
  ended: ({ message }) => say(message), // this actor is gone for good
});
```

## world.open(type, key, options)

It returns a `Stub`: a frozen object whose two methods are `send`
([Sending commands](/sending/)) and `close` ([below](#stubclose)). Its actor is the one the guide
writes as `<type>.<key>`, `table.main` here.

`open` throws, and opens nothing:

- a `TypeError` for a type or a key that breaks its rule (below);
- a `TypeError` for an option it does not take, naming it, or for a handler that is not a function;
- an `Error` when the page holds 16 stubs already ([below](#how-many-stubs)).

### The type

The actor type's name, a string, as `jamfox.toml` names it: 1 to 40 of `a-z`, `0-9` and `-`,
starting with a letter or a digit. The client checks only the form. A type the game does not have
is opened, and its stub ends, saying "this game has no such actor"
([Limits](https://docs.jamfox.com/concepts/limits/#names)).

### The key

A string of 1 to 64 of `A-Z`, `a-z`, `0-9`, `-` and `_`. Anything else is a `TypeError`, a number
among them: write `"7"`, not `7`.

The key must be the one the actor type writes. In the Rust SDK, an actor type declares its key
type in `actor_types!`
([Rust SDK](https://docs.jamfox.com/reference/rust-sdk/)):

| Key type in the Rust SDK                 | The key the page passes               |
| ---------------------------------------- | ------------------------------------- |
| `key Main`                               | `"main"`                              |
| `key String`, `key PlayerId`, an integer | its own text: `"7"`, or a player's id |
| `key json T`                             | `jamfox.key(value)` (below)           |

A well-formed key that the actor type does not read makes an actor that ends at once, and the
stub ends with it ([Limits](https://docs.jamfox.com/concepts/limits/#names)).

### jamfox.key(value)

Returns the key that an actor type whose keys are written as JSON (`key json` in the Rust SDK)
writes for `value`: the unpadded base64url of `JSON.stringify(value)`.

```js
const world = jamfox.join();

const region = world.open("region", jamfox.key([4, 7])); // the key "WzQsN10"
```

- An object's members are written in the order the page wrote them, which must be the order of the
  Rust struct's fields.
- It throws a `TypeError`, at any depth, for a number that is not a safe integer (a fraction,
  `NaN`, an infinity, or one beyond 2^53 − 1 either way), and for an object with a member named by
  a whole number, such as `"0"` or `"12"`, which JavaScript puts before the other members whatever
  order they were written in.
- It throws a `TypeError` for a value `JSON.stringify` writes nothing for, such as `undefined` or a
  function, and passes on the `TypeError` that `JSON.stringify` throws for a `BigInt` or a cycle.
- It does not check the length. A key is at most 64 characters, which is a JSON text of at most 48
  bytes; past that, `open` throws.

### The options

`options` is an object of four handlers. All are optional, and so is `options`.

| Option       | Called with                           | When                                                   |
| ------------ | ------------------------------------- | ------------------------------------------------------ |
| `on`         | an object mapping a kind to a handler | the actor sends a message of that kind                 |
| `replied`    | `{ id, kind, payload }`               | the actor replies to one of this page's commands       |
| `connection` | `"open"` or `"reconnecting"`          | the server has taken the stub, or it has been down 3 s |
| `ended`      | `{ message }`, a sentence             | the stub has ended, for good                           |

[Receiving messages](/receiving/) covers `on` and `replied`, and
[Connection and endings](/connection-and-endings/) covers `connection` and `ended`.

- An option with any other name is a `TypeError` that names it:
  ``jamfox: open takes no `onn`; it takes on, replied, connection and ended``.
- `replied`, `connection` and `ended`, when given, must be functions. `on` must be an object, and
  each of its members a function; a member that is not is a `TypeError` naming its kind.
- No handler is called while `open` runs.

Give every handler in this one call. There is no way to add one later, and a handler added after an
`await` could miss what arrived first.

### Opening the same actor again

While the page holds a stub to an actor, `open` of the same type and key returns that same stub.
The options passed are not used, and not checked: the stub keeps the handlers it was opened with.
To change them, close the stub and open it again.

A stub that has ended is no longer held, and a later `open` of the same type and key asks afresh,
with the options given then. For an actor that ended itself, it reaches the new actor made under
that key ([Actors and worlds](https://docs.jamfox.com/concepts/actors-and-worlds/#how-an-actor-ends)).
The stub is taken at once, so `connection` says `open`, and the new actor hears the player arrive
once the ended one has been deleted: normally a fraction of a second later, and longer while the
ended actor is still owed answers by other actors. The commands that were waiting on the ended stub
were rejected when it ended ([Connection and endings](/connection-and-endings/#a-stubs-end)), and
none of them is sent to the new actor.

So a game that offers to play again after a match can keep the same actor and reset it, open a new
actor under a new key, or open the same key again once the stub has ended. Here a button opens it
again:

```js
const world = jamfox.join();
const again = document.getElementById("again");

function sit() {
  again.hidden = true;
  world.open("table", "main", {
    on: { View: draw },
    ended: ({ message }) => {
      say(message);
      again.hidden = false; // the next open reaches the actor made in this one's place
    },
  });
}

again.addEventListener("click", sit);
sit();
```

### How many stubs

A page holds at most 16 stubs at once. Opening a seventeenth actor throws an `Error`:
`jamfox: a page holds at most 16 stubs at once; close one first`. A stub stops counting once the
page closes it or it ends. Opening an actor the page holds a stub to already counts nothing.

## stub.close()

Closes the stub, and the actor hears the player leave at once
([Players and pages](https://docs.jamfox.com/concepts/players-and-pages/#connecting)). After it:

- none of the stub's handlers is called again, `ended` included;
- its `send` rejects at once with a `jamfox.SendFailed` whose message is
  `This stub has been closed.`;
- `open` of the same actor opens a new stub, with the options given then.

`close` does not fail the commands the stub sent that have no answer yet:

- a command the server had already taken is still answered, and its `send` settles as usual;
- a command the client was still holding, because 16 of the stub's commands were already waiting
  for answers or the stub was down, waits for the page to open the same actor again. It is sent
  then, and its `send` settles once that actor has handled it. If the page never opens the actor
  again, that `send` never settles.

A reply to any of them goes to the stub the page holds to that actor when it arrives, if any
([Receiving messages](/receiving/#replies)).

Closing a stub that is closed already, or has ended, or whose world has ended, does nothing.

A page going away does not close its stubs: the actor hears the player leave 5 seconds later,
unless the player is back by then. To have a player leave at once, close the stub.
