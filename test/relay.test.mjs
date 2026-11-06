// client.js on its own, in a real browser, against a stand-in for the outer half that speaks the
// relay, as the platform specifies it, saying only what each case has it say. What is tested is
// what the README promises a game's page, as far as it is client.js's to keep: what the page is
// told and when, what it asks the outer half for, how it numbers its commands and knows their
// replies, what it makes of MessagePack both ways, and when it stops for good. What the outer half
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

// A command's meta: a document's tag, then the command's id, four bytes each, big-endian.
function meta(tag, id) {
  const bytes = Buffer.alloc(8);
  bytes.writeUInt32BE(tag);
  bytes.writeUInt32BE(id, 4);
  return raw(Array.from(bytes));
}

// A refusal's payload as every SDK writes it: the refused kind, then the reason as MessagePack,
// each after its length, four bytes little-endian; then whatever a later SDK appends.
function refusal(kind, reason, appended = []) {
  const field = (bytes) => {
    const length = Buffer.alloc(4);
    length.writeUInt32LE(bytes.length);
    return [length, Buffer.from(bytes)];
  };
  return raw(
    Array.from(Buffer.concat([...field(Buffer.from(kind)), ...field(encode(reason)), ...appended])),
  );
}

const sends = (heard) => heard.filter(({ type }) => type === "send");
const tagOf = (send) => Buffer.from(send.meta.bytes).readUInt32BE(0);
const idOf = (send) => Buffer.from(send.meta.bytes).readUInt32BE(4);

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

// Joins, has the stand-in say who the page plays as, and waits until the page has been told: the
// `joins`th document in the frame to join.
async function joined(page, player = "alice", joins = 1) {
  await page.evaluate(() => {
    globalThis.world = joinNoting();
  });
  await relay.eventually(async () => (await page.joins()).length === joins, "the join");
  await page.say({ type: "joined", player });
  await page.until(has("world", "joined", player), "the page being told who it plays as");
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
  test("a page joins by posting one join with a port of its own, and is told who it plays as", async () => {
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
    await page.say({ type: "joined", player: "alice" });
    const seen = await page.until((seen) => seen.length > 0, "the page being told");
    assert.deepEqual(seen, [{ from: "world", what: "joined", detail: "alice" }]);
    assert.deepEqual(await page.posted(), []);
    assert.deepEqual(await page.heard(), []);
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
    assert.deepEqual(told(seen, "echo"), [
      { what: "failed", detail: { name: "SendFailed", message: ended.detail, sendFailed: true } },
    ]);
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
        ["echo", "main", { replied() {}, reply() {} }],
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
      "TypeError: jamfox: open takes no `reply`; it takes on, replied, connection and ended",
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
      {
        what: "failed",
        detail: { name: "SendFailed", message: "This stub has been closed.", sendFailed: true },
      },
    ]);
    // Anything said after the close would have been heard by the time of the open after it.
    await page.evaluate(() => world.open("table", "main"));
    assert.deepEqual(await page.hears((heard) => heard.length === 3, "the open after"), [
      { type: "open", actor: ECHO },
      { type: "close", actor: ECHO },
      { type: "open", actor: TABLE },
    ]);
  });

  test("a stub closed with a command unanswered keeps it waiting: the outer half's answer settles it, and its reply goes to the stub opened again", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      globalThis.first = world.open("echo", "main", noting("first"));
      sending("first", first, "Echo", "kept");
    });
    await page.hears((heard) => sends(heard).length === 1, "the command");
    await page.evaluate(() => {
      first.close();
      world.open("echo", "main", noting("second", ["Echoed"]));
    });
    // The page asks for nothing more than the open: sending the command again is the outer half's.
    const heard = await page.hears((heard) => heard.length === 4, "the close and the open");
    assert.deepEqual(
      heard.map(({ type }) => type),
      ["open", "send", "close", "open"],
    );
    const [command] = sends(heard);
    await page.say({ type: "sent", id: 1, outcome: { ok: true } });
    await page.until(has("first", "sent", 1), "the kept command settling");
    await page.say({
      type: "message",
      actor: ECHO,
      kind: "Echoed",
      data: packed("kept"),
      meta: meta(tagOf(command), 1),
    });
    const seen = await page.until(has("second", "replied"), "the reply");
    assert.deepEqual(told(seen, "second"), [
      { what: "replied", detail: { id: 1, kind: "Echoed", payload: "kept" } },
    ]);
  });
});

describe("send", () => {
  test("send says the kind, the payload as MessagePack and a meta of the document's tag and the id, and resolves with the id when the outer half answers", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      const echo = world.open("echo", "main", noting("echo"));
      sending("echo", echo, "Echo", { value: "déjà vu 🦊" });
      sending("echo", echo, "Echo");
      sending("echo", echo, "Other", [1, 2]);
    });
    const heard = sends(await page.hears((heard) => sends(heard).length === 3, "three commands"));
    assert.deepEqual(
      heard.map(({ id, actor, kind, body }) => ({ id, actor, kind, body: decode(body.bytes) })),
      [
        { id: 1, actor: ECHO, kind: "Echo", body: { value: "déjà vu 🦊" } },
        { id: 2, actor: ECHO, kind: "Echo", body: null },
        { id: 3, actor: ECHO, kind: "Other", body: [1, 2] },
      ],
    );
    for (const send of heard) {
      assert.equal(send.meta.bytes.length, 8);
      assert.equal(idOf(send), send.id);
      assert.equal(tagOf(send), tagOf(heard[0]));
    }
    // Each settles as it is answered, whatever order they were sent in.
    for (const id of [2, 3, 1]) {
      await page.say({ type: "sent", id, outcome: { ok: true } });
      await page.until(has("echo", "sent", id), `command ${id} settling`);
    }
    assert.deepEqual(
      told(await page.seen(), "echo").map(({ detail }) => detail),
      [2, 3, 1],
    );
  });

  test("another document's tag is drawn afresh, and it numbers its commands from 1 again", async () => {
    const page = await open();
    const tags = [];
    for (const joins of [1, 2]) {
      await joined(page, "alice", joins);
      await page.evaluate(() => sending("echo", world.open("echo", "main"), "Echo", null));
      const heard = await page.hears((heard) => sends(heard).length === joins, "the command");
      const send = sends(heard).at(-1);
      assert.equal(send.id, 1);
      tags.push(tagOf(send));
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
    // A chance of one in 2^32 that the two draws are the same.
    assert.notEqual(tags[0], tags[1]);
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
    const failed = (message) => ({ name: "SendFailed", message, sendFailed: true });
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

describe("messages and replies", () => {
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

  test("a message is a reply only when its meta carries this document's tag and an id it has sent", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      sending("echo", world.open("echo", "main", noting("echo", ["Echoed"])), "Echo", null);
    });
    const [command] = sends(await page.hears((heard) => sends(heard).length === 1, "a command"));
    const tag = tagOf(command);
    const metas = [
      ["mine", meta(tag, 1)],
      ["not sent yet", meta(tag, 2)],
      ["no id", meta(tag, 0)],
      ["another document's", meta((tag + 1) % 2 ** 32, 1)],
      ["too short", raw(meta(tag, 1).bytes.slice(0, 7))],
      ["too long", raw([...meta(tag, 1).bytes, 0])],
      ["none", raw([])],
      ["not bytes", "as text"],
    ];
    for (const [value, said] of metas) {
      await page.say({
        type: "message",
        actor: ECHO,
        kind: "Echoed",
        data: packed(value),
        meta: said,
      });
    }
    await page.say({ type: "message", actor: ECHO, kind: "Echoed", data: packed("no meta") });
    await mark(page, "echo", ECHO);
    assert.deepEqual(told(await page.seen(), "echo"), [
      { what: "replied", detail: { id: 1, kind: "Echoed", payload: "mine" } },
      ...metas.slice(1).map(([value]) => ({ what: "Echoed", detail: value })),
      { what: "Echoed", detail: "no meta" },
      { what: "Mark", detail: marks },
    ]);
  });

  test("a reply to a stub that takes none is dropped, and never reaches its kind's handler", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      const quiet = world.open("echo", "main", noting("quiet", ["Echoed"], { replied: false }));
      sending("quiet", quiet, "Echo", null);
    });
    const [command] = sends(await page.hears((heard) => sends(heard).length === 1, "a command"));
    await page.say({
      type: "message",
      actor: ECHO,
      kind: "Echoed",
      data: packed("a reply"),
      meta: meta(tagOf(command), 1),
    });
    await mark(page, "quiet", ECHO);
    assert.deepEqual(told(await page.seen(), "quiet"), [{ what: "Mark", detail: marks }]);
  });

  test("a Refused hands over its reason, to replied as a reply and to on as a message, and its bytes to replied when it holds none", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => {
      const echo = world.open("echo", "main", noting("echo", ["Refused"]));
      for (let n = 0; n < 5; n++) sending("echo", echo, "Move", n);
    });
    const [command] = sends(await page.hears((heard) => sends(heard).length === 5, "commands"));
    const tag = tagOf(command);
    const replies = [
      refusal("Move", "not your turn"),
      refusal("Move", { why: "not now", tries: 2 }),
      refusal("Move", null),
      // A field a later SDK appends is passed over.
      refusal("Move", "later", [Buffer.from([1, 2, 3])]),
      // One that keeps to no SDK, whose reason is cut short.
      raw([4, 0, 0, 0, 0x4d]),
    ];
    for (const [at, data] of replies.entries()) {
      await page.say({
        type: "message",
        actor: ECHO,
        kind: "Refused",
        data,
        meta: meta(tag, at + 1),
      });
    }
    await page.say({
      type: "message",
      actor: ECHO,
      kind: "Refused",
      data: refusal("Move", "as a message"),
    });
    await page.say({ type: "message", actor: ECHO, kind: "Refused", data: raw([1, 2]) });
    await mark(page, "echo", ECHO);
    const reply = (id, payload) => ({ what: "replied", detail: { id, kind: "Refused", payload } });
    assert.deepEqual(told(await page.seen(), "echo"), [
      reply(1, "not your turn"),
      reply(2, { why: "not now", tries: 2 }),
      reply(3, null),
      reply(4, "later"),
      reply(5, { Uint8Array: [4, 0, 0, 0, 0x4d] }),
      { what: "Refused", detail: "as a message" },
      { what: "Mark", detail: marks },
    ]);
  });

  test("what the page holds no stub or handler for is passed over, as is what the relay has no word for", async () => {
    const page = await open();
    await joined(page);
    await page.evaluate(() => world.open("echo", "main", noting("echo", ["Echoed"])));
    for (const said of [
      { type: "message", actor: "actor/other.main", kind: "Echoed", data: packed("elsewhere") },
      { type: "message", actor: ECHO, kind: "Unhandled", data: packed("unhandled") },
      { type: "message", actor: ECHO, kind: "Echoed", data: "not bytes" },
      { type: "up", actor: "actor/other.main" },
      { type: "ended", actor: "actor/other.main", message: "Not this one." },
      { type: "sent", id: 99, outcome: { ok: true } },
      { type: "newer", actor: ECHO },
      "a string",
      null,
      42,
    ]) {
      await page.say(said);
    }
    await mark(page, "echo", ECHO);
    assert.deepEqual(await page.seen(), [
      { from: "world", what: "joined", detail: "alice" },
      { from: "echo", what: "Mark", detail: marks },
    ]);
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
      { what: "failed", detail: { name: "SendFailed", message, sendFailed: true } },
    ]);
    // The world plays on.
    await mark(page, "table", TABLE);
    assert.deepEqual(told(await page.seen(), "world"), [{ what: "joined", detail: "alice" }]);
    assert.deepEqual(sends(await page.heard()), []);
  });

  test("the world's end is told once, settles every command waiting, and every send after rejects in its words", async () => {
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
      { what: "joined", detail: "alice" },
      { what: "ended", detail: message },
    ]);
    const failed = (message) => ({
      what: "failed",
      detail: { name: "SendFailed", message, sendFailed: true },
    });
    assert.deepEqual(told(seen, "echo"), [failed("This game has ended."), failed(message)]);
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
      { what: "joined", detail: "alice" },
      { what: "ended", detail: message },
    ]);
    assert.deepEqual(told(seen, "echo"), [
      { what: "failed", detail: { name: "SendFailed", message, sendFailed: true } },
    ]);
  });
});
