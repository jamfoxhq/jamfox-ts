---
title: Values
description: "Payloads are MessagePack both ways: exactly which JavaScript values send takes and how each is written, which it rejects, and what each MessagePack value becomes for a handler, with 64-bit integers, bytes and maps."
---

A command's payload and a message's payload are MessagePack, as the Rust SDK writes and reads them.
The client holds its own codec: `send` encodes the value it is given, and a handler gets the
payload decoded into plain values. No other encoding is offered.

```js
const world = jamfox.join();
const table = world.open("table", "main");

// An object, a string, an array of numbers, bytes, an exact 64-bit integer, and a member left out.
table.send("Save", {
  name: "first",
  scores: [3, 1.5],
  bytes: new Uint8Array([0, 255]),
  seed: 18446744073709551615n,
  note: undefined,
});
```

## What send takes

| The value                                                                  | Is written as                                                                           |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `null`, or `undefined` as the whole value                                  | nil                                                                                     |
| `true`, `false`                                                            | a boolean                                                                               |
| a safe integer, from −(2^53 − 1) to 2^53 − 1                               | an integer, in its shortest form (`-0` is written as `0`)                               |
| any other number: a fraction, beyond the safe integers, `NaN`, an infinity | a 64-bit float                                                                          |
| a `BigInt` from −2^63 to 2^64 − 1                                          | a 64-bit integer                                                                        |
| a string                                                                   | a string, in UTF-8                                                                      |
| a `Uint8Array`                                                             | bytes (MessagePack's bin)                                                               |
| an array                                                                   | an array; an element that is `undefined`, or a hole, is nil                             |
| an object made by `{}` or with no prototype                                | a map of its own enumerable members, in order; a member that is `undefined` is left out |

A `Uint8Array` or an object made in another frame counts the same.

Anything else makes `send` reject with a `TypeError` and send nothing, naming what it was given:
`jamfox: send takes plain data (objects, arrays, strings, numbers, booleans, null, Uint8Arrays and
BigInts), and this is a Date`. That covers a `Date`, a `Map`, a `Set`, an instance of a class, a
function, a symbol, an `ArrayBuffer` and every typed array but `Uint8Array`. Convert them first: a
`Date` to its number or string, a `Map` to an object or an array of pairs.

A `BigInt` beyond 64 bits, and data nested more than 512 levels deep (such as an object that holds
itself), are `TypeError`s too.

A number that is a whole number but not a safe integer, such as `2 ** 60`, is written as a float.
To send an exact 64-bit integer, send a `BigInt`, or a string.

A payload, encoded, is at most 64 KiB ([Limits](https://docs.jamfox.com/concepts/limits/#messages-and-commands)).

## What a handler gets

| MessagePack                                 | The handler gets                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------ |
| nil, or a payload of no bytes               | `null`                                                                               |
| a boolean                                   | `true` or `false`                                                                    |
| an integer                                  | a number; one beyond 2^53 either way is the nearest double, as `JSON.parse` gives it |
| a 32-bit or 64-bit float                    | a number                                                                             |
| a string                                    | a string                                                                             |
| bytes                                       | a `Uint8Array` of the page's own                                                     |
| an array                                    | an array                                                                             |
| a map whose keys are all strings or numbers | an object; a number key becomes its text, as `1` becomes `"1"`                       |
| any other map                               | a `Map`, its keys decoded too                                                        |

A handler never gets a `BigInt` or `undefined`. A game that needs an exact 64-bit integer at the
page sends it as a string. A member named `__proto__` is a member like any other, as `JSON.parse`
makes it.

A payload does not decode when it holds a MessagePack extension, which no Jamfox SDK writes, or the
byte `0xc1`, a string that is not UTF-8, a value cut short, bytes left over after the value, or
data nested more than 512 levels deep. A message that does not decode is skipped
([Receiving messages](/receiving/)), and a refusal's reason that does not decode is its bytes
([Sending commands](/sending/#jamfoxrefused)).
