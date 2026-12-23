# The Jamfox browser client

[`client.js`](client.js) is the script through which a [Jamfox](https://docs.jamfox.com) game's page
reaches its world: it joins the world, opens a stub to each actor the page talks to, sends the
actors commands and hands the page the messages they send it. [`client.d.ts`](client.d.ts) declares
it for TypeScript.

## Loading it

Jamfox serves the client at `/_jamfox/client.js`, the same under `jamfox serve` as on Jamfox, so a
page installs nothing and loads it with a plain script tag before its own scripts. For TypeScript,
the declarations are the package `jamfox`, installed from this repository by the release's tag:

```sh
npm install --save-dev github:jamfoxhq/jamfox-ts#v0.2.0
```

## An example

A page for a counter that every player shares, the world's one actor of type `counter`: it sends
the page a `Value` and takes `Increment`.

`index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Counter</title>
  </head>
  <body>
    <p id="status">Connecting…</p>
    <button type="button" id="increment">Increment</button>

    <script src="/_jamfox/client.js"></script>
    <script src="game.js"></script>
  </body>
</html>
```

`game.js`:

```js
const shown = document.getElementById("status");

function say(message) {
  shown.textContent = message;
}

const world = jamfox.join({ ended: ({ message }) => say(message) });
const counter = world.open("counter", "main", {
  on: { Value: ({ value }) => say(`The count is ${value}.`) },
  ended: ({ message }) => say(message),
});

document.getElementById("increment").addEventListener("click", () => {
  counter.send("Increment").catch((failed) => say(failed.message));
});
```

## Documentation

- The reference, at [docs.jamfox.com/client/](https://docs.jamfox.com/client/), documents the whole
  API. Start with [Opening an actor](https://docs.jamfox.com/client/stubs/),
  [Sending commands](https://docs.jamfox.com/client/sending/) and
  [Connection and endings](https://docs.jamfox.com/client/connection-and-endings/). Its sources are
  in [`docs/`](docs).
- The guide, at [docs.jamfox.com](https://docs.jamfox.com), says how the platform behaves: worlds,
  players and pages, the sandboxed frame a page runs in, limits, and how to build, test and deploy
  a game.

## Development

`./ci.sh` runs every check that CI runs: formatting, the declarations' type check, the tests in
headless Chromium, the reference's samples, the documentation's links, the reference's build and
the crate that hands the servers the script. It needs Node 24, npm and cargo on `PATH`, and
Playwright's Chromium, which `npx playwright install chromium` fetches. A release is made by the
`tag` workflow, which tags the version `package.json` and `Cargo.toml` name and attaches the built
reference to the tag's release.

## Licence

Licensed under either of the [Apache License, Version 2.0](LICENSE-APACHE) or the
[MIT licence](LICENSE-MIT), at your option.
