// client.js on its own, in a real browser, against a stand-in for the outer half that speaks the
// relay, as the platform specifies it, saying only what each case has it say. What is tested is
// what the reference promises a game's page, as far as it is client.js's to keep: what the page is
// told and when, what it asks the outer half for, how it numbers its commands and settles each
// with what came of it, what it makes of MessagePack both ways, and when it stops for good. What the outer half
// does with a stub or a command, sending it on a socket and sending it again, is the outer half's,
// and is tested with it.

import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";

// A MessagePack codec that is not the client's own, so that what the client writes and reads is
// held to the format rather than to itself.
import { decode, encode } from "@msgpack/msgpack";

import * as relay from "./relay.mjs";

let browser;
let server;
before(async () => {
  [browser, server] = await Promise.all([relay.browser(), relay.serve()]);
});
afterEach(() => relay.closeAll());
after(async () => {
  await browser?.close();
  await server?.close();
});

const open = (options) => relay.open(browser, server.origin, options);

const ECHO = "actor/echo.main";
const TABLE = "actor/table.main";

// `value` as MessagePack, as bytes cross between the test and the stand-in.
const packed = (value, options) => ({ bytes: Array.from(encode(value, options)) });
const raw = (bytes) => ({ bytes });

// A MessagePack map of `entries`, written out by hand, since this codec writes no Map as one.
const map = (...entries) =>
  raw([0x80 | entries.length, ...entries.flat().flatMap((value) => Array.from(encode(value)))]);

const sends = (heard) => heard.filter(({ type }) => type === "send");

// What the test page notes of a send that rejected.
const failed = (message) => ({ name: "SendFailed", message, sendFailed: true, refused: false });
const refused = (message, reason) => ({
  name: "Refused",
  message,
  sendFailed: false,
  refused: true,
  reason,
});

// What the page was told about `from`, the world or a stub the test named.
const told = (seen, from) =>
  seen.filter((said) => said.from === from).map(({ what, detail }) => ({ what, detail }));
const has = (from, what, detail) => (seen) =>
  told(seen, from).some(
    (said) => said.what === what && (detail === undefined || isDeep(said.detail, detail)),
  );
const isDeep = (a, b) => {
  try {
    assert.deepStrictEqual(a, b);
    return true;
  } catch {
    return false;
  }
};

// The player every test's page plays as, with their document as the outer half gives it, and what
// the page's `joined` is given of it.
const ALICE = { player: "alice", document: { profile: { handle: "ada" } } };
const JOINED = { player: "alice", profile: { handle: "ada" } };

// Joins, has the stand-in say who the page plays as, and waits until the page has been told: the
// `joins`th document in the frame to join.
async function joined(page, joins = 1) {
  await page.evaluate(() => {
    globalThis.world = joinNoting();
  });
  await relay.eventually(async () => (await page.joins()).length === joins, "the join");
  await page.say({ type: "joined", ...ALICE });
  await page.until(has("world", "joined", JOINED), "the page being told who it plays as");
}

// Says a Mark to the stub the page calls `name`, to `actor`, and waits for it: whatever the
// stand-in said before it has arrived by then, since a port keeps its messages in order.
let marks = 0;
async function mark(page, name, actor) {
  marks += 1;
  await page.say({ type: "message", actor, kind: "Mark", data: packed(marks) });
  await page.until(has(name, "Mark", marks), `mark ${marks}`);
}

// Stops the page's clock where it is, so that a timer runs only when the test moves it on.
const paused = (page) => page.clock.pauseAt(Date.now() + 10_000);

describe("joining", () => {
  test("a page joins by posting one join with a port of its own, and is told who it plays as and their profile", async () => {
    const page = await open();
    const before = await page.evaluate(() => {
      globalThis.world = joinNoting();
      return seen.length;
    });
    // Told afterwards, as it is told everything, so that `join` has returned by then.
    assert.equal(before, 0);
    const joins = await relay.eventually(async () => {
      const joins = await page.joins();
      return joins.length > 0 && joins;
    }, "the join");
    assert.deepEqual(joins, [{ said: { jamfox: { type: "join" } }, ports: 1 }]);
    // A section of the document this client does not name is not given to the page.
    await page.say({
      type: "joined",
      player: "alice",
      document: { profile: { handle: "ada" }, friends: { ids: ["bob"] } },
    });
    const seen = await page.until((seen) => seen.length > 0, "the page being told");
    assert.deepEqual(seen, [{ from: "world", what: "joined", detail: JOINED }]);
    assert.deepEqual(await page.posted(), []);
    assert.deepEqual(await page.heard(), []);
  });

  test("joined can come again: a second one reaches the handler with its profile, and the page's stubs play on", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => world.open("echo", "main", noting("echo")));
    await mark(page, "echo", ECHO);
    await page.say({
      type: "joined",
      player: "alice",
      document: { profile: { handle: "countess" } },
    });
    await mark(page, "echo", ECHO);
    assert.deepEqual(await page.seen(), [
      { from: "world", what: "joined", detail: JOINED },
      { from: "echo", what: "Mark", detail: marks - 1 },
      {
        from: "world",
        what: "joined",
        detail: { player: "alice", profile: { handle: "countess" } },
      },
      { from: "echo", what: "Mark", detail: marks },
    ]);
  });

  test("a page joins once, and join takes only the handlers it names", async () => {
    const page = await open();
    const thrown = await page.evaluate(() => {
      const outcome = (call) => {
        try {
          call();
          return "returned";
        } catch (error) {
          return `${error.name}: ${error.message}`;
        }
      };
      return [
        outcome(() => jamfox.join({ joined() {}, rejected() {} })),
        outcome(() => jamfox.join({ ended: "not a function" })),
        outcome(() => jamfox.join({})),
        outcome(() => jamfox.join({})),
      ];
    });
    assert.deepEqual(thrown, [
      "TypeError: jamfox: join takes no `rejected`; it takes joined and ended",
      "TypeError: jamfox: `ended` is not a function",
      "returned",
      "Error: jamfox: this page has joined its world already; join once, as it loads",
    ]);
    await relay.eventually(async () => (await page.joins()).length === 1, "the one join");
  });

  test("a game's page that nothing frames ends once join has returned, and sends nothing", async () => {
    const page = await open({ framed: false });
    const before = await page.evaluate(() => {
      const world = joinNoting();
      const before = seen.length;
      sending("echo", world.open("echo", "main", noting("echo")), "Echo", null);
      return before;
    });
    assert.equal(before, 0);
    const seen = await page.until(has("echo", "failed"), "the send failing");
    const [ended] = told(seen, "world");
    assert.equal(ended.what, "ended");
    assert.match(ended.detail, /plays inside the page that holds its connection/);
    assert.deepEqual(told(seen, "echo"), [{ what: "failed", detail: failed(ended.detail) }]);
  });

  test("a document going for good says leave", async () => {
    const page = await open();
    await joined(page);
    // Scheduled, so that the evaluation has returned before the frame's document goes.
    await page.evaluate(() => setTimeout(() => location.assign("game.html?again"), 0));
    const heard = await page.hears((heard) => heard.length > 0, "the leave");
    assert.deepEqual(heard, [{ type: "leave" }]);
  });
});

describe("stubs", () => {
  test("open asks for a stub to actor/<type>.<key>, once for as long as the page holds it", async () => {
    const page = await open();
    await joined(page);
    const again = await page.evaluate(() => {
      const echo = world.open("echo", "main");
      world.open("table", "Ab_-9");
      world.open("region", jamfox.key([4, 7]));
      world.open(`a${"-".repeat(39)}`, "k".repeat(64));
      return world.open("echo", "main", noting("unused")) === echo;
    });
    assert.ok(again, "a second open gave another stub");
    await page.evaluate(() => world.open("echo", "last"));
    const heard = await page.hears((heard) => heard.length === 5, "five opens");
    assert.deepEqual(heard, [
      { type: "open", actor: ECHO },
      { type: "open", actor: "actor/table.Ab_-9" },
      { type: "open", actor: `actor/region.${Buffer.from("[4,7]").toString("base64url")}` },
      { type: "open", actor: `actor/a${"-".repeat(39)}.${"k".repeat(64)}` },
      { type: "open", actor: "actor/echo.last" },
    ]);
  });

  test("a type or a key that is none, or an option open does not take, is a TypeError, and nothing is asked", async () => {
    const page = await open();
    await joined(page);
    const thrown = await page.evaluate(() =>
      [
        ["Echo", "main"],
        ["", "main"],
        ["-echo", "main"],
        ["e".repeat(41), "main"],
        ["echo.main", "main"],
        [7, "main"],
        ["echo", ""],
        ["echo", "k".repeat(65)],
        ["echo", "a.b"],
        ["echo", "a b"],
        ["echo", 7],
        // A page written for a client that gave a command's replies to their own handler.
        ["echo", "main", { replied() {} }],
        ["echo", "main", { on: { Board: "not a function" } }],
        ["echo", "main", { on: null }],
      ].map(([type, key, handlers]) => {
        try {
          world.open(type, key, handlers);
          return "opened";
        } catch (error) {
          return `${error.name}: ${error.message}`;
        }
      }),
    );
    const type =
      "TypeError: jamfox: open takes an actor's type, as jamfox.toml names it: 1 to 40 of a-z, " +
      "0-9 and -, starting with a letter or digit";
    const key =
      "TypeError: jamfox: open takes an actor's key, 1 to 64 of A-Z, a-z, 0-9, - and _: a " +
      "string, or jamfox.key(value) for a key its type writes as JSON";
    assert.deepEqual(thrown, [
      ...Array(6).fill(type),
      ...Array(5).fill(key),
      "TypeError: jamfox: open takes no `replied`; it takes on, connection and ended",
      "TypeError: jamfox: the handler for Board is not a function",
      "TypeError: jamfox: `on` maps each message kind to the function that handles it",
    ]);
    await page.evaluate(() => world.open("echo", "main"));
    assert.deepEqual(await page.hears((heard) => heard.length > 0, "the open"), [
      { type: "open", actor: ECHO },
    ]);
  });

  test("a page holds at most sixteen stubs, and a seventeenth open throws until one is closed", async () => {
    const page = await open();
    await joined(page);
    const outcomes = await page.evaluate(() => {
      const held = [];
      for (let n = 1; n <= 16; n++) held.push(world.open("table", String(n)));
      const outcome = (call) => {
        try {
          call();
          return "opened";
        } catch (error) {
          return `${error.name}: ${error.message}`;
        }
      };
      const outcomes = [
        outcome(() => world.open("table", "17")),
        // One held is given back however many are held.
        outcome(() => world.open("table", "16")),
      ];
      held[0].close();
      outcomes.push(outcome(() => world.open("table", "17")));
      return outcomes;
    });
    assert.deepEqual(outcomes, [
      "Error: jamfox: a page holds at most 16 stubs at once; close one first",
      "opened",
      "opened",
    ]);
    const heard = await page.hears(
      (heard) => heard.length === 18,
      "sixteen opens, a close, an open",
    );
    assert.deepEqual(heard, [
      ...Array.from({ length: 16 }, (_, at) => ({ type: "open", actor: `actor/table.${at + 1}` })),
      { type: "close", actor: "actor/table.1" },
      { type: "open", actor: "actor/table.17" },
    ]);
  });

  test("close asks once to close the stub, and a send through it after rejects at once, sending nothing", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      const echo = world.open("echo", "main", noting("echo"));
      echo.close();
      echo.close();
      sending("echo", echo, "Echo", null);
    });
    const seen = await page.until(has("echo", "failed"), "the send failing");
    assert.deepEqual(told(seen, "echo"), [
      { what: "failed", detail: failed("This stub has been closed.") },
    ]);
    // Anything said after the close would have been heard by the time of the open after it.
    await page.evaluate(() => world.open("table", "main"));
    assert.deepEqual(await page.hears((heard) => heard.length === 3, "the open after"), [
      { type: "open", actor: ECHO },
      { type: "close", actor: ECHO },
      { type: "open", actor: TABLE },
    ]);
  });

  test("a stub closed with commands unanswered settles each with what the outer half answers, and asks for nothing more", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      globalThis.first = world.open("echo", "main", noting("first"));
      sending("first", first, "Echo", "taken");
      sending("first", first, "Echo", "refused");
      sending("first", first, "Echo", "held");
    });
    await page.hears((heard) => sends(heard).length === 3, "the commands");
    await page.evaluate(() => {
      first.close();
      world.open("echo", "main", noting("second"));
    });
    // Sending a command again, or turning one away that was never sent, is the outer half's.
    const heard = await page.hears((heard) => heard.length === 6, "the close and the open");
    assert.deepEqual(
      heard.map(({ type }) => type),
      ["open", "send", "send", "send", "close", "open"],
    );
    // The two the server had taken are answered with what came of them; the one the outer half
    // still held, unsent, is answered in its words.
    await page.say({ type: "sent", id: 1, outcome: { ok: true } });
    await page.say({ type: "sent", id: 2, outcome: { ok: false, refused: packed("not now") } });
    const closed = "This stub has been closed.";
    await page.say({ type: "sent", id: 3, outcome: { ok: false, message: closed } });
    const seen = await page.until(
      (seen) => told(seen, "first").length === 3,
      "the three commands settling",
    );
    assert.deepEqual(told(seen, "first"), [
      { what: "sent", detail: "nothing" },
      { what: "failed", detail: refused("not now", "not now") },
      { what: "failed", detail: failed(closed) },
    ]);
    // The stub opened again is told nothing of them.
    assert.deepEqual(told(seen, "second"), []);
  });
});

describe("send", () => {
  test("send says its id, the actor, the kind and the payload as MessagePack, and resolves with nothing once the outer half answers that the actor took it", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      const echo = world.open("echo", "main", noting("echo"));
      sending("echo", echo, "Echo", { value: "déjà vu 🦊" });
      sending("echo", echo, "Echo");
      sending("echo", echo, "Other", [1, 2]);
    });
    const heard = sends(await page.hears((heard) => sends(heard).length === 3, "three commands"));
    // Nothing else: a command carries no meta, and no id of the page's own reaches the actor.
    assert.deepEqual(
      heard.map((send) => ({ ...send, body: decode(send.body.bytes) })),
      [
        { type: "send", id: 1, actor: ECHO, kind: "Echo", body: { value: "déjà vu 🦊" } },
        { type: "send", id: 2, actor: ECHO, kind: "Echo", body: null },
        { type: "send", id: 3, actor: ECHO, kind: "Other", body: [1, 2] },
      ],
    );
    // Each settles as it is answered, whatever order they were sent in.
    for (const [at, id] of [2, 3, 1].entries()) {
      await page.say({ type: "sent", id, outcome: { ok: true } });
      await page.until((seen) => told(seen, "echo").length === at + 1, `command ${id} settling`);
    }
    assert.deepEqual(told(await page.seen(), "echo"), [
      { what: "sent", detail: "nothing" },
      { what: "sent", detail: "nothing" },
      { what: "sent", detail: "nothing" },
    ]);
  });

  test("another document numbers its commands from 1 again", async () => {
    const page = await open();
    for (const joins of [1, 2]) {
      await joined(page, joins);
      await page.evaluate(() => sending("echo", world.open("echo", "main"), "Echo", null));
      const heard = await page.hears((heard) => sends(heard).length === joins, "the command");
      assert.equal(sends(heard).at(-1).id, 1);
      await page.evaluate(() => setTimeout(() => location.reload(), 0));
      // Loaded again once the frame holds a document that has been told nothing.
      await relay.eventually(
        () =>
          page
            .evaluate(() => typeof joinNoting === "function" && seen.length === 0)
            .catch(() => false),
        "the page loading again",
      );
    }
  });

  test("send rejects with a SendFailed in the outer half's words, and a stub the outer half says is gone ends", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      globalThis.echo = world.open("echo", "main", noting("echo"));
      globalThis.table = world.open("table", "main", noting("table"));
      sending("echo", echo, "Echo", 1);
      sending("echo", echo, "Echo", 2);
    });
    await page.hears((heard) => sends(heard).length === 2, "two commands");
    await page.say({ type: "sent", id: 1, outcome: { ok: false, message: "It failed." } });
    await page.until(has("echo", "failed", failed("It failed.")), "the first failing");
    const gone = "This game has no such actor.";
    await page.say({ type: "sent", id: 2, outcome: { ok: false, gone: true, message: gone } });
    await page.until(has("echo", "failed", failed(gone)), "the second failing");
    await page.evaluate(() => sending("echo", echo, "Echo", 3));
    const seen = await page.until(
      (seen) => told(seen, "echo").filter(({ what }) => what === "failed").length === 3,
      "the third failing",
    );
    assert.deepEqual(told(seen, "echo"), [
      { what: "failed", detail: failed("It failed.") },
      { what: "ended", detail: gone },
      { what: "failed", detail: failed(gone) },
      { what: "failed", detail: failed(gone) },
    ]);
    // The other stub plays on, and the one that ended is no longer held: opening it asks again.
    await page.evaluate(() => sending("table", table, "Roll", null));
    await page.evaluate(() => world.open("echo", "main"));
    const heard = await page.hears((heard) => heard.length === 6, "the table's command, an open");
    assert.deepEqual(
      heard.slice(4).map(({ type, actor }) => ({ type, actor })),
      [
        { type: "send", actor: TABLE },
        { type: "open", actor: ECHO },
      ],
    );
  });

  test("a kind or a value send cannot write is a TypeError, and nothing is sent", async () => {
    const page = await open();
    await joined(page);
    const refused = await page.evaluate(async () => {
      const echo = world.open("echo", "main");
      const outcomes = [];
      for (const [kind, value] of [
        ["", null],
        [7, null],
        ["Echo", new Date(0)],
        ["Echo", { at: new Map([[1, 2]]) }],
        ["Echo", [new (class Point {})()]],
        ["Echo", 2n ** 64n],
        ["Echo", -(2n ** 63n) - 1n],
        ["Echo", () => {}],
        ["Echo", Symbol("no")],
      ]) {
        try {
          await echo.send(kind, value);
          outcomes.push("sent");
        } catch (error) {
          outcomes.push(`${error.name}: ${error.message}`);
        }
      }
      sending("echo", echo, "Echo", "after");
      return outcomes;
    });
    const plain =
      "TypeError: jamfox: send takes plain data (objects, arrays, strings, numbers, booleans, " +
      "null, Uint8Arrays and BigInts), and this is";
    const kind = "TypeError: jamfox: send takes a command's kind, as a non-empty string";
    const bigint = "TypeError: jamfox: send takes a BigInt that 64 bits hold";
    assert.deepEqual(refused, [
      kind,
      kind,
      `${plain} a Date`,
      `${plain} a Map`,
      `${plain} a Point`,
      bigint,
      bigint,
      `${plain} a function`,
      `${plain} a symbol`,
    ]);
    // What was refused took no id: the first command sent is still 1.
    const heard = await page.hears((heard) => sends(heard).length > 0, "the command after");
    assert.deepEqual(
      sends(heard).map(({ id, body }) => ({ id, body: decode(body.bytes) })),
      [{ id: 1, body: "after" }],
    );
  });

  test("send writes plain data as MessagePack: integers as integers, other numbers as floats, bytes as bin, and what JSON leaves out left out", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      const echo = world.open("echo", "main");
      const bare = Object.create(null);
      bare.a = 1;
      const values = [
        {
          nested: { list: [1, 2.5, "three", null, true, false] },
          text: "déjà vu 🦊",
          long: "a string longer than thirty-one bytes, and then some",
          bytes: new Uint8Array([0, 255]),
          bare,
          gone: undefined,
          holes: [undefined, 1],
        },
        [0, 127, 128, 255, 256, 65535, 65536, 2 ** 32 - 1, -1, -32, -33, -128, -129, -32768],
        [-32769, -(2 ** 31), 2 ** 32, 2 ** 53 - 1, -(2 ** 53 - 1)],
        [2n ** 64n - 1n, -(2n ** 63n), 7n],
        [1.5, -0.25, 2 ** 53, NaN, Infinity, -Infinity],
        3,
        1.5,
      ];
      for (const value of values) sending("echo", echo, "Echo", value);
    });
    const heard = sends(await page.hears((heard) => sends(heard).length === 7, "seven commands"));
    const bodies = heard.map(({ body }) => decode(body.bytes, { useBigInt64: true }));
    assert.deepEqual(bodies[0], {
      nested: { list: [1, 2.5, "three", null, true, false] },
      text: "déjà vu 🦊",
      long: "a string longer than thirty-one bytes, and then some",
      bytes: new Uint8Array([0, 255]),
      bare: { a: 1 },
      holes: [null, 1],
    });
    assert.deepEqual(bodies[1], [
      0,
      127,
      128,
      255,
      256,
      65535,
      65536,
      2 ** 32 - 1,
      -1,
      -32,
      -33,
      -128,
      -129,
      -32768,
    ]);
    // Past 32 bits, a whole number is a 64-bit integer, which this codec reads as a BigInt.
    assert.deepEqual(bodies[2], [-32769, -(2 ** 31), 2n ** 32n, 2n ** 53n - 1n, -(2n ** 53n - 1n)]);
    assert.deepEqual(bodies[3], [2n ** 64n - 1n, -(2n ** 63n), 7n]);
    // A number beyond 2^53 is not a safe integer, and so is written as a float.
    assert.deepEqual(bodies[4], [1.5, -0.25, 2 ** 53, NaN, Infinity, -Infinity]);
    assert.deepEqual(heard[5].body.bytes, [0x03]);
    assert.deepEqual(heard[6].body.bytes, Array.from(encode(1.5)));
  });
});

describe("messages", () => {
  test("a message's payload reaches its handler decoded into plain values", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => world.open("echo", "main", noting("echo", ["Board"])));
    const values = [
      [
        packed({ nested: { list: [1, 2.5, "three", null, true] } }),
        { nested: { list: [1, 2.5, "three", null, true] } },
      ],
      [packed("déjà vu 🦊"), "déjà vu 🦊"],
      [packed("é".repeat(40)), "é".repeat(40)],
      [packed(new Uint8Array([1, 2, 3])), { Uint8Array: [1, 2, 3] }],
      // An integer beyond 2^53 is the nearest double.
      [packed(2n ** 60n + 1n, { useBigInt64: true }), 2 ** 60],
      [packed(-(2n ** 60n) - 1n, { useBigInt64: true }), -(2 ** 60)],
      [packed(1.5, { forceFloat32: true }), 1.5],
      [packed([NaN, -Infinity]), [NaN, -Infinity]],
      // A map is an object when its keys are all strings or numbers, and a Map otherwise.
      [map([1, "one"], ["two", 2]), { 1: "one", two: 2 }],
      [
        map([true, "yes"], [null, "no"]),
        {
          Map: [
            [true, "yes"],
            [null, "no"],
          ],
        },
      ],
      [raw([]), null],
    ];
    for (const [data] of values) {
      await page.say({ type: "message", actor: ECHO, kind: "Board", data });
    }
    const seen = await page.until(
      (seen) => told(seen, "echo").length === values.length,
      "every value",
    );
    assert.deepEqual(
      told(seen, "echo").map(({ detail }) => detail),
      values.map(([, value]) => value),
    );
  });

  test("a message that does not decode is skipped with a line on the console", async () => {
    const page = await open();
    await joined(page);
    const errors = [];
    page.page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.evaluate(() => world.open("echo", "main", noting("echo", ["Board"])));
    for (const bytes of [
      // An extension, which no jamfox SDK writes.
      [0xd4, 0x01, 0x00],
      // Bytes left over after the value.
      [0xc0, 0xc0],
      // A byte that begins no value, and a value cut short.
      [0xc1],
      [0x92, 0x01],
      // Text that is not UTF-8.
      [0xa1, 0xff],
    ]) {
      await page.say({ type: "message", actor: ECHO, kind: "Board", data: raw(bytes) });
    }
    await mark(page, "echo", ECHO);
    assert.deepEqual(told(await page.seen(), "echo"), [{ what: "Mark", detail: marks }]);
    await relay.eventually(() => errors.length === 5, "five lines on the console");
    for (const error of errors) assert.match(error, /^jamfox: a Board message does not decode/);
  });

  test("a message of any kind goes to its handler in on, Refused among them, and a meta that comes with it is passed over", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      const echo = world.open("echo", "main", noting("echo", ["Echoed", "Refused"]));
      sending("echo", echo, "Echo", null);
    });
    await page.hears((heard) => sends(heard).length === 1, "a command");
    // What an outer half that relays a meta says, as one written for a client before this one
    // would: the meta is nothing to this client, so nothing it holds makes a message more.
    const meta = raw([0, 0, 0, 1, 0, 0, 0, 1]);
    await page.say({ type: "message", actor: ECHO, kind: "Echoed", data: packed("one"), meta });
    await page.say({
      type: "message",
      actor: ECHO,
      kind: "Refused",
      data: packed({ why: "a name" }),
    });
    await page.say({
      type: "message",
      actor: ECHO,
      kind: "Refused",
      data: packed("as text"),
      meta,
    });
    await mark(page, "echo", ECHO);
    assert.deepEqual(told(await page.seen(), "echo"), [
      { what: "Echoed", detail: "one" },
      { what: "Refused", detail: { why: "a name" } },
      { what: "Refused", detail: "as text" },
      { what: "Mark", detail: marks },
    ]);
  });

  test("what the page holds no stub or handler for is passed over, as is what is no relay message", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => world.open("echo", "main", noting("echo", ["Echoed"])));
    for (const said of [
      { type: "message", actor: "actor/other.main", kind: "Echoed", data: packed("elsewhere") },
      { type: "message", actor: ECHO, kind: "Unhandled", data: packed("unhandled") },
      { type: "message", actor: ECHO, kind: "Echoed", data: "not bytes" },
      { type: "up", actor: "actor/other.main" },
      { type: "ended", actor: "actor/other.main", message: "Not this one." },
      "a string",
      null,
      42,
    ]) {
      await page.say(said);
    }
    await mark(page, "echo", ECHO);
    assert.deepEqual(await page.seen(), [
      { from: "world", what: "joined", detail: JOINED },
      { from: "echo", what: "Mark", detail: marks },
    ]);
  });

  // So that an outer half that says more than this client knows of breaks no page built on it.
  test("a relay message of a type this client does not know is passed over, and the next one is heard", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => world.open("echo", "main", noting("echo")));
    // Of both shapes the relay's messages have: one about the world, with the player's document
    // as `joined` has it, and one about a stub.
    for (const said of [
      { type: "newer", player: "alice", document: { profile: { handle: "countess" } } },
      { type: "newer", actor: ECHO, message: "About this stub." },
    ]) {
      await page.say(said);
    }
    await mark(page, "echo", ECHO);
    assert.deepEqual(await page.seen(), [
      { from: "world", what: "joined", detail: JOINED },
      { from: "echo", what: "Mark", detail: marks },
    ]);
    assert.deepEqual(await page.heard(), [{ type: "open", actor: ECHO }]);
  });
});

describe("a command's outcome", () => {
  test("a refusal rejects send with a jamfox.Refused carrying the game's reason, decoded, as its message when it is a string", async () => {
    const page = await open();
    await joined(page);
    const reasons = [
      [packed("not your turn"), "not your turn", "not your turn"],
      [packed({ why: "not now", tries: 2 }), { why: "not now", tries: 2 }],
      // A unit struct or (), as the SDK writes it, and a reason of no bytes at all.
      [packed(null), null],
      [raw([]), null],
      [packed(""), "", ""],
      [map([true, "yes"]), { Map: [[true, "yes"]] }],
      // A reason that does not decode, from an actor that keeps to no SDK, is handed over as its
      // bytes, so that a refusal always reaches the page as one.
      [raw([0xc1, 7]), { Uint8Array: [0xc1, 7] }],
    ];
    await page.evaluate((count) => {
      const echo = world.open("echo", "main", noting("echo"));
      for (let n = 0; n < count; n++) sending("echo", echo, "Move", n);
    }, reasons.length);
    await page.hears((heard) => sends(heard).length === reasons.length, "the commands");
    for (const [at, [bytes]] of reasons.entries()) {
      await page.say({ type: "sent", id: at + 1, outcome: { ok: false, refused: bytes } });
    }
    const seen = await page.until(
      (seen) => told(seen, "echo").length === reasons.length,
      "every refusal",
    );
    const sentence = "The game refused this command.";
    assert.deepEqual(
      told(seen, "echo"),
      reasons.map(([, reason, message = sentence]) => ({
        what: "failed",
        detail: refused(message, reason),
      })),
    );
    // A Refused is an Error, and no SendFailed; a stub it came through plays on.
    const shape = await page.evaluate(() => {
      const refusal = new jamfox.Refused({ why: "no" });
      return {
        error: refusal instanceof Error,
        sendFailed: refusal instanceof jamfox.SendFailed,
        name: refusal.name,
        message: refusal.message,
        reason: refusal.reason,
      };
    });
    assert.deepEqual(shape, {
      error: true,
      sendFailed: false,
      name: "Refused",
      message: sentence,
      reason: { why: "no" },
    });
    await mark(page, "echo", ECHO);
  });

  test("only the game's refusal is a Refused: a command that did not run rejects with a SendFailed in the outer half's words, and the stub plays on", async () => {
    const page = await open();
    await joined(page);
    // The sentences Jamfox gives for a command the game could not read, one it failed on, and one
    // that waited for an actor that ended before it ran.
    const sentences = [
      "the game could not read this command: no handler for command Fly",
      "the game failed on this command and did not finish it",
      "this actor has ended: the key is not one this game takes",
    ];
    await page.evaluate((count) => {
      const echo = world.open("echo", "main", noting("echo"));
      for (let n = 0; n < count; n++) sending("echo", echo, "Fly", n);
    }, sentences.length);
    await page.hears((heard) => sends(heard).length === sentences.length, "the commands");
    for (const [at, message] of sentences.entries()) {
      await page.say({ type: "sent", id: at + 1, outcome: { ok: false, message } });
    }
    const seen = await page.until(
      (seen) => told(seen, "echo").length === sentences.length,
      "every failure",
    );
    assert.deepEqual(
      told(seen, "echo"),
      sentences.map((message) => ({ what: "failed", detail: failed(message) })),
    );
    await mark(page, "echo", ECHO);
  });

  test("a command whose stub went down and came back is still the one command: it settles once, with its real outcome", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      sending("echo", world.open("echo", "main", noting("echo")), "Move", "e4");
    });
    await page.hears((heard) => sends(heard).length === 1, "the command");
    // The socket goes and comes back, and the outer half sends the command again itself: the page
    // says nothing more, and its send waits.
    await page.say({ type: "down", actor: ECHO });
    await page.say({ type: "up", actor: ECHO });
    await mark(page, "echo", ECHO);
    // The answer to the command sent again carries the game's refusal, from the actor's record of
    // what it took; a second answer to the same id, which no outer half should give, is passed
    // over.
    await page.say({
      type: "sent",
      id: 1,
      outcome: { ok: false, refused: packed("not your turn") },
    });
    await page.say({ type: "sent", id: 1, outcome: { ok: true } });
    await mark(page, "echo", ECHO);
    assert.deepEqual(
      told(await page.seen(), "echo").filter(({ what }) => what !== "Mark"),
      [
        { what: "connection", detail: "open" },
        { what: "failed", detail: refused("not your turn", "not your turn") },
      ],
    );
    assert.deepEqual(
      (await page.heard()).map(({ type }) => type),
      ["open", "send"],
    );
  });

  test("an answer to an id that is not waiting is passed over, and one that is not an object fails its command", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      sending("echo", world.open("echo", "main", noting("echo")), "Move", 1);
    });
    await page.hears((heard) => sends(heard).length === 1, "the command");
    for (const id of [0, 2, 99, "1", null]) {
      await page.say({ type: "sent", id, outcome: { ok: false, refused: packed("not this") } });
    }
    await mark(page, "echo", ECHO);
    assert.deepEqual(told(await page.seen(), "echo"), [{ what: "Mark", detail: marks }]);
    await page.say({ type: "sent", id: 1, outcome: "taken" });
    const seen = await page.until(has("echo", "failed"), "the command failing");
    assert.deepEqual(told(seen, "echo").at(-1), {
      what: "failed",
      detail: failed(
        "The page that plays this game answered this command in a way this client cannot read.",
      ),
    });
  });

  test("a command carries no meta, so an outer half that requires one fails every command, saying so", async () => {
    // An outer half written for a client before this one, which numbered its commands in a meta,
    // refuses a command without one with this sentence, rather than sending it: a page served
    // this client by such an outer half sees every send fail, and no command run as if refused.
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      sending("echo", world.open("echo", "main", noting("echo")), "Move", 1);
    });
    const [command] = sends(await page.hears((heard) => sends(heard).length === 1, "a command"));
    assert.ok(!Object.hasOwn(command, "meta"), JSON.stringify(command));
    const sentence = "A command's meta is bytes, a Uint8Array.";
    await page.say({ type: "sent", id: 1, outcome: { ok: false, message: sentence } });
    const seen = await page.until(has("echo", "failed"), "the command failing");
    assert.deepEqual(told(seen, "echo"), [{ what: "failed", detail: failed(sentence) }]);
  });
});

describe("connection and ended", () => {
  test("a stub is open once it is up, and reconnecting only once it has been down for 3 s, never twice in a row", async () => {
    const page = await open({ clock: true });
    await joined(page);
    await page.evaluate(() => world.open("echo", "main", noting("echo")));
    await paused(page);
    const states = async () =>
      told(await page.seen(), "echo")
        .filter(({ what }) => what === "connection")
        .map(({ detail }) => detail);
    const down = () => page.say({ type: "down", actor: ECHO });
    const up = () => page.say({ type: "up", actor: ECHO });

    await up();
    await up();
    await mark(page, "echo", ECHO);
    assert.deepEqual(await states(), ["open"]);

    await down();
    await page.clock.runFor(2_999);
    await mark(page, "echo", ECHO);
    assert.deepEqual(await states(), ["open"]);
    await page.clock.runFor(1);
    await relay.eventually(async () => (await states()).length === 2, "reconnecting");
    await up();
    await mark(page, "echo", ECHO);
    assert.deepEqual(await states(), ["open", "reconnecting", "open"]);

    // Said again for each socket that does not open, which leaves the wait where it began.
    await down();
    await page.clock.runFor(2_000);
    await down();
    await page.clock.runFor(1_000);
    await relay.eventually(async () => (await states()).length === 4, "reconnecting again");
    await up();

    // A blip put right within the 3 s says nothing at all.
    await down();
    await page.clock.runFor(1_000);
    await up();
    await page.clock.runFor(10_000);
    await mark(page, "echo", ECHO);
    assert.deepEqual(await states(), ["open", "reconnecting", "open", "reconnecting", "open"]);
  });

  test("an actor that cannot run is reconnecting after 3 s with why, said again only when why is another, and open once it runs, while its command waits", async () => {
    const page = await open({ clock: true });
    await joined(page);
    await page.evaluate(() => {
      sending("echo", world.open("echo", "main", noting("echo")), "Move", 1);
    });
    await page.hears((heard) => sends(heard).length === 1, "the command");
    await paused(page);
    const states = async () =>
      told(await page.seen(), "echo")
        .filter(({ what }) => what === "connection")
        .map(({ detail }) => detail);
    const cannot = { code: "cannot-start", message: "this actor cannot run just now" };
    await page.say({ type: "up", actor: ECHO });
    await page.say({ type: "down", actor: ECHO, why: cannot });
    await page.clock.runFor(2_999);
    await mark(page, "echo", ECHO);
    assert.deepEqual(await states(), ["open"]);
    await page.clock.runFor(1);
    await relay.eventually(async () => (await states()).length === 2, "reconnecting, with why");
    // The same trouble said again says nothing; another sentence does, at once, and so does a
    // code the page may not know; and a `why` that lacks a string for its code or its sentence is
    // none.
    await page.say({ type: "down", actor: ECHO, why: cannot });
    const other = { code: "cannot-start", message: "this actor cannot run just now, again" };
    await page.say({ type: "down", actor: ECHO, why: other });
    const newer = { code: "some-later-code", message: "this actor cannot run just now, again" };
    await page.say({ type: "down", actor: ECHO, why: newer });
    await page.say({ type: "down", actor: ECHO, why: { code: 7, message: "a sentence" } });
    await page.say({ type: "down", actor: ECHO, why: { message: "a sentence" } });
    await page.say({ type: "up", actor: ECHO });
    await mark(page, "echo", ECHO);
    assert.deepEqual(await states(), [
      "open",
      ["reconnecting", cannot],
      ["reconnecting", other],
      ["reconnecting", newer],
      "reconnecting",
      "open",
    ]);
    // The command waited throughout, and settles with what came of it once the actor ran.
    assert.ok(!has("echo", "failed")(await page.seen()));
    await page.say({ type: "sent", id: 1, outcome: { ok: true } });
    await page.until(has("echo", "sent"), "the command settling");
  });

  test("an actor given up ends its stub, and its waiting command rejects in the outer half's words", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      sending("echo", world.open("echo", "main", noting("echo")), "Move", 1);
      world.open("table", "main", noting("table"));
    });
    await page.hears((heard) => sends(heard).length === 1, "the command");
    await page.say({
      type: "down",
      actor: ECHO,
      why: { code: "cannot-start", message: "this actor cannot run just now" },
    });
    const message = "this actor could not start, and has been given up";
    await page.say({ type: "sent", id: 1, outcome: { ok: false, gone: true, message } });
    await page.say({ type: "ended", actor: ECHO, message });
    await mark(page, "table", TABLE);
    // The stub ends as the answer says it is gone, and the outer half's ended after is passed over.
    assert.deepEqual(told(await page.seen(), "echo"), [
      { what: "ended", detail: message },
      { what: "failed", detail: failed(message) },
    ]);
  });

  test("a stub that ends is told once, is told nothing after, and a send through it rejects in the outer half's words", async () => {
    const page = await open({ clock: true });
    await joined(page);
    await page.evaluate(() => {
      globalThis.echo = world.open("echo", "main", noting("echo", ["Echoed"]));
      world.open("table", "main", noting("table"));
    });
    await paused(page);
    const message = "This game has no such actor.";
    await page.say({ type: "down", actor: ECHO });
    await page.say({ type: "ended", actor: ECHO, message });
    await page.say({ type: "ended", actor: ECHO, message: "Again." });
    await page.say({ type: "message", actor: ECHO, kind: "Echoed", data: packed("after") });
    await page.say({ type: "up", actor: ECHO });
    await page.clock.runFor(5_000);
    await page.evaluate(() => sending("echo", echo, "Echo", null));
    const seen = await page.until(has("echo", "failed"), "the send failing");
    assert.deepEqual(told(seen, "echo"), [
      { what: "ended", detail: message },
      { what: "failed", detail: failed(message) },
    ]);
    // The world plays on.
    await mark(page, "table", TABLE);
    assert.deepEqual(told(await page.seen(), "world"), [{ what: "joined", detail: JOINED }]);
    assert.deepEqual(sends(await page.heard()), []);
  });

  test("the world's end is told once, and every command waiting and every send after rejects in its words", async () => {
    const page = await open({ clock: true });
    await joined(page);
    await page.evaluate(() => {
      globalThis.echo = world.open("echo", "main", noting("echo", ["Echoed"]));
      sending("echo", echo, "Echo", "waiting");
    });
    await page.hears((heard) => sends(heard).length === 1, "the command");
    await paused(page);
    const message = "This game is being played in another tab.";
    await page.say({ type: "down", actor: ECHO });
    await page.say({ type: "ended", message });
    await page.until(has("echo", "failed"), "the waiting command failing");
    await page.evaluate(() => {
      sending("echo", echo, "Echo", "after");
      world.open("table", "main", noting("table"));
    });
    await page.until(
      (seen) => told(seen, "echo").filter(({ what }) => what === "failed").length === 2,
      "the send after failing",
    );
    // The port is closed, so nothing said now reaches the page; nor does its own timer.
    await page.say({ type: "ended", message: "Again." });
    await page.say({ type: "message", actor: ECHO, kind: "Echoed", data: packed("after") });
    await page.clock.runFor(5_000);
    await new Promise((later) => setTimeout(later, 200));
    const seen = await page.seen();
    assert.deepEqual(told(seen, "world"), [
      { what: "joined", detail: JOINED },
      { what: "ended", detail: message },
    ]);
    const rejected = { what: "failed", detail: failed(message) };
    assert.deepEqual(told(seen, "echo"), [rejected, rejected]);
    assert.deepEqual(told(seen, "table"), []);
    assert.deepEqual(
      (await page.heard()).map(({ type }) => type),
      ["open", "send"],
    );
  });

  test("a command the outer half answers as final ends the world in its words", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      sending("echo", world.open("echo", "main", noting("echo")), "Echo", null);
    });
    await page.hears((heard) => sends(heard).length === 1, "the command");
    const message = "This world is gone.";
    await page.say({ type: "sent", id: 1, outcome: { ok: false, final: true, message } });
    const seen = await page.until(has("echo", "failed"), "the command failing");
    assert.deepEqual(told(seen, "world"), [
      { what: "joined", detail: JOINED },
      { what: "ended", detail: message },
    ]);
    assert.deepEqual(told(seen, "echo"), [{ what: "failed", detail: failed(message) }]);
  });
});
