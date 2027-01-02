---
title: API index
description: "Every public name of the browser client, the global jamfox and what it holds, each with one line saying what it is and a link to the page that documents it."
---

Every name `client.js` gives a page, and every type `client.d.ts` declares.

## Functions and classes

| Name                             | What it is                                                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `jamfox`                         | The global the script defines, a frozen object holding `join`, `key`, `Refused` and `SendFailed`. ([Overview](/#loading-it))                     |
| `jamfox.join(options)`           | Joins the page's world, once, and returns its `World`. ([Joining a world](/joining/#jamfoxjoinoptions))                                          |
| `jamfox.key(value)`              | The key, base64url of JSON, of an actor type whose keys are written as JSON. ([Opening an actor](/stubs/#jamfoxkeyvalue))                        |
| `jamfox.Refused`                 | The `Error` a `send` rejects with when the game's code refused the command, with its `reason`. ([Sending commands](/sending/#jamfoxrefused))     |
| `jamfox.SendFailed`              | The `Error` a `send` rejects with when the command did not run, with a sentence for the player. ([Sending commands](/sending/#jamfoxsendfailed)) |
| `world.open(type, key, options)` | Opens a stub to the world's actor of that type and key, or returns the one held. ([Opening an actor](/stubs/#worldopentype-key-options))         |
| `stub.send(kind, value)`         | Sends a command; resolves once the actor has taken it. ([Sending commands](/sending/#stubsendkind-value))                                        |
| `stub.close()`                   | Closes the stub, and the actor hears the player leave. ([Opening an actor](/stubs/#stubclose))                                                   |

## Handlers

| Name         | Given to      | Called with                             | When                                                                                                                                   |
| ------------ | ------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `joined`     | `jamfox.join` | `{ player, profile }`                   | The page learns which player it plays as, and their profile; again if it changed. ([Joining a world](/joining/#joined))                |
| `ended`      | `jamfox.join` | `{ message }`                           | The world has ended for the page, for good. ([Joining a world](/joining/#ended))                                                       |
| `on[kind]`   | `world.open`  | the payload                             | The actor sends a message of that kind. ([Receiving messages](/receiving/#on))                                                         |
| `connection` | `world.open`  | `"open"` or `"reconnecting"`, and `why` | The stub is taken, or has been down 3 s; `why` for an actor's trouble. ([Connection and endings](/connection-and-endings/#connection)) |
| `ended`      | `world.open`  | `{ message }`                           | The stub has ended, for good. ([Connection and endings](/connection-and-endings/#a-stubs-end))                                         |

## Types

| Name                     | What it is                                                                                    |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `jamfox.World`           | What `join` returns: `open`. ([Types](/types/#the-declarations))                              |
| `jamfox.Stub`            | What `open` returns: `send` and `close`. ([Types](/types/#the-declarations))                  |
| `jamfox.JoinOptions`     | The options of `join`: `joined` and `ended`. ([Types](/types/#the-declarations))              |
| `jamfox.Profile`         | What `joined` is told of the player: their `handle`. ([Joining a world](/joining/#joined))    |
| `jamfox.OpenOptions`     | The options of `open`: `on`, `connection` and `ended`. ([Types](/types/#the-declarations))    |
| `jamfox.ConnectionState` | `"open"` or `"reconnecting"`. ([Connection and endings](/connection-and-endings/#connection)) |
| `jamfox.Value`           | What a handler is given, decoded from MessagePack. ([Values](/values/#what-a-handler-gets))   |
| `jamfox.Sendable`        | What `send` takes. ([Values](/values/#what-send-takes))                                       |
