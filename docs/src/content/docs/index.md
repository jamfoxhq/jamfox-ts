---
title: Jamfox browser client
description: "What the browser client is, how a game's page loads it, the smallest complete page, and which page of this reference says what."
---

The browser client is `client.js`, the script through which a Jamfox game's page reaches its
world. The page runs in the player's browser, and the world's actors run on Jamfox's servers. With
the client, the page joins the world, opens a **stub** to each actor it talks to, sends the actor
**commands** and handles the **messages** the actor sends it.
[Players and pages](https://docs.jamfox.com/concepts/players-and-pages/) in the Jamfox guide says
how pages and actors behave; this reference says exactly what the client's API does.

## Loading it

Jamfox serves the client at `/_jamfox/client.js`, the same under `jamfox serve` as on Jamfox.
Nothing is installed, and a game does not pick the client's version: a page runs the client it is
served. This reference describes one release of the client, the one its menu names.

`client.js` is a classic script that defines one global, `jamfox`. Load it with a plain script tag
before the game's own scripts, whether those are classic scripts or modules:

```html
<script src="/_jamfox/client.js"></script>
<script src="game.js"></script>
```

It is the one file a page loads by an absolute path. Load the page's own files by relative paths
([Writing the page](https://docs.jamfox.com/guides/writing-the-page/#paths)).

## The smallest complete page

A page for the starter game, rock, paper, scissors for two, cut down from its `ui/` directory in
[jamfoxhq/starter](https://github.com/jamfoxhq/starter). The actor is the world's one `table`, keyed
`main`. It sends each player a `View` of the game and takes `Throw` commands.

`index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Rock, paper, scissors</title>
  </head>
  <body>
    <p id="scores">Connecting…</p>
    <button type="button" data-hand="Rock">Rock</button>
    <button type="button" data-hand="Paper">Paper</button>
    <button type="button" data-hand="Scissors">Scissors</button>
    <p id="flash" role="status"></p>

    <script src="/_jamfox/client.js"></script>
    <script src="game.js"></script>
  </body>
</html>
```

`game.js`:

```js
const flash = document.getElementById("flash");
const scores = document.getElementById("scores");

// Join the world once, then open the world's one actor, `table.main`, giving every handler at once.
const world = jamfox.join({
  ended: ({ message }) => say(message), // the game is over for this page, for good
});
const table = world.open("table", "main", {
  on: { View: draw }, // the actor's messages, by kind; a kind with no handler here is dropped
  connection: (state) => say(state === "reconnecting" ? "Reconnecting…" : ""),
  ended: ({ message }) => say(message), // this actor is gone for good
});

for (const button of document.querySelectorAll("[data-hand]")) {
  const hand = button.getAttribute("data-hand");
  button.addEventListener("click", () => send("Throw", { hand }));
}

// Resolves once the actor has taken the command, whose effect arrives as a View. Rejects with a
// jamfox.Refused when the actor refused it, whose message is its reason, and with a
// jamfox.SendFailed, a sentence, when it did not run.
async function send(kind, payload) {
  say("");
  try {
    await table.send(kind, payload);
  } catch (failed) {
    say(failed.message); // why, for the player
  }
}

// What the table sent this player: `you` is their seat, or null while they watch.
function draw({ you, seats }) {
  say("");
  const shown = seats.map((seat) => seat.score).join(" to ");
  scores.textContent = you === null ? `Watching: ${shown}` : `Scores: ${shown}`;
}

function say(message) {
  flash.textContent = message;
}
```

The starter's own page draws much more of the view; its actor's code says what a `View` holds.

## The pages of this reference

- [Joining a world](/joining/): `jamfox.join`, `joined` with the player's id and profile, and the
  world's `ended`, and a page that nothing frames.
- [Opening an actor](/stubs/): `world.open`, actor types and keys, `jamfox.key`, the options a stub
  takes, how many stubs a page holds, and `stub.close`.
- [Sending commands](/sending/): `stub.send`, when it resolves, when it rejects, the game's
  refusals as `jamfox.Refused`, and `jamfox.SendFailed`.
- [Receiving messages](/receiving/): `on`, by kind.
- [Values](/values/): what `send` takes and what handlers get.
- [Connection and endings](/connection-and-endings/): the `connection` states and their timing,
  and what ends a stub or the world.
- [Types](/types/): `client.d.ts`, how a TypeScript project takes it in, and every type it
  declares.
- [API index](/api/): every public name, with a line each.
