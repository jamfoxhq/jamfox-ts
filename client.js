// The jamfox browser client: how a game's page reaches its world. Jamfox serves it at
// /_jamfox/client.js, the same under `jamfox serve` as when deployed, so one page works under
// either.
//
//   const world = jamfox.join({
//     joined: ({ player, profile }) => …,    // who this page plays as, before any actor's
//                                            // message; it can come again, on reconnecting
//     ended: ({ message }) => …,             // for good, with a sentence for the player
//   });
//   const match = world.open("match", "main", { // a stub to the world's actor of type `match`
//                                              // whose key is `main`; jamfox.key([4, 7]) writes
//                                              // a key its type writes as JSON
//     on: { Board: (board) => draw(board) }, // the actor's message kinds, decoded
//     connection: (state, why) => …,         // "open", or "reconnecting", for this stub, with
//                                            // `why` when the trouble is the actor's
//     ended: ({ message }) => …,             // for good, with a sentence saying why
//   });
//
//   // Resolves once the actor has taken the command; rejects with a jamfox.Refused, carrying the
//   // game's reason, when the game's code refused it, and with a jamfox.SendFailed otherwise.
//   await match.send("Move", { from: "e2", to: "e4" });
//   match.close();
//
// A page reaches an actor of its world only through a stub to it, which `open` opens, waking the
// actor or making it, and the actor hears the player arrive. Opening a stub the page holds gives it
// back as it is, its handlers unchanged. `close` closes it, and the actor hears the player leave; a
// command it had sent still settles with what came of it. The platform may close a stub for now,
// when its actor is too busy to take a command, and opens it again by itself after a wait; and it
// says when an actor cannot run just now, and again when it runs. Either way the stub is down,
// reported "reconnecting" once it has stayed down a while, with `why` when the trouble is the
// actor's: a fixed `code`, "cannot-start" today, and the server's sentence as its `message`.
//
// What came of a command is the outcome of its `send`, and nothing else: the outer page answers
// each command the page sends, by an id the two halves alone know, with whether the actor took it,
// the game's code refused it, with the reason's bytes, or it did not run, with a sentence. A
// message an actor sends is a message, whatever its kind: none answers a command.
//
// Payloads are MessagePack both ways, as the jamfox SDK writes and reads them (MessagePack, below):
// a message is decoded into plain values before its handler sees it, a refusal's reason before
// `send` rejects with it, and `send` encodes the value it is given, which must be plain data.
//
// A game's page runs in a frame sandboxed to an origin of its own, with no cookies and no storage,
// inside the page that plays it: the site's, or `jamfox serve`'s. That outer page holds the
// connection to the world, and whatever proves who the player is, and relays everything between the
// world and this page by postMessage. So this page never holds anything that proves who the player
// is, and never reaches a server itself. A payload crosses the relay as bytes in both directions,
// and a refusal's reason towards the page, as the actor wrote them or will read them; that they
// are MessagePack is this half's to say, so a client for another encoding is another of this file,
// and nothing of the outer page's changes.
//
// A stub says what it handles up front, in one object, because a handler added after an await
// could miss what arrived first. A page joins once, as it loads.
//
// A classic script, which a game's page loads with a plain script tag whether its own scripts are
// classic or modules.

(() => {
  "use strict";

  // A socket closes for a blip the outer page puts right within a couple of seconds, opening
  // another after a second or a little more, which the server takes at once; so a connection is
  // reported as reconnecting only once it has stayed down this long. Saying it every time is how
  // a connection that is fine comes to look like one that is not.
  const PATIENCE_MS = 3000;

  // The most stubs a page may hold at once.
  const STUB_LIMIT = 16;

  const encoder = new TextEncoder();
  const utf8 = new TextDecoder("utf-8", { fatal: true });

  let joining = false;

  // Why `send` failed when the game's own code did not refuse the command: the game could not read
  // it, or failed on it, or it was not taken, for a reason that would hold however often it was
  // sent, or the game, the stub or the actor ended first, or the page closed the stub before it was
  // sent. A command that failed changed nothing, since only a timer's handler commits part way;
  // whether to try it again is the player's to say. Its message is the server's sentence, or the
  // client's. A connection that goes, an actor too busy to take a command just now, or one that
  // cannot run just now, is no failure: the command is kept, and sent again by itself once the stub
  // is open again, under the number it went with, which the game runs once however often it comes,
  // and `send` settles with what came of it.
  class SendFailed extends Error {
    constructor(message) {
      super(message);
      this.name = "SendFailed";
    }
  }

  // Why `send` failed when the game's own code refused the command: `reason` is the value the game
  // gave, decoded, or its bytes when they do not decode, so that a refusal always reaches the page.
  // Its message is the reason when that is a string, so that a page that shows every failure's
  // message shows a refusal's too. A sibling of SendFailed rather than a kind of it, since the one
  // is the game's answer and the other says the game gave none.
  class Refused extends Error {
    constructor(reason) {
      super(typeof reason === "string" ? reason : "The game refused this command.");
      this.name = "Refused";
      this.reason = reason;
    }
  }

  function join(options) {
    const { joined, ended } = checked(options, JOIN, "join");
    if (joining) {
      throw new Error("jamfox: this page has joined its world already; join once, as it loads");
    }
    joining = true;
    const transport = choose();
    // Set once the game has ended for good, from which point nothing more reaches the page.
    let over = null;
    // Each stub the page holds, by its actor's name.
    const stubs = new Map();

    const end = (message) => {
      if (over) return;
      over = { message };
      for (const stub of stubs.values()) stub.stop();
      transport.end(message);
      if (ended) ended({ message });
    };
    const listener = {
      // The outer half gives the player's document with their id: an object of sections, of
      // which the page is given the ones this client names, the profile today.
      joined(player, sections) {
        if (over || !joined) return;
        joined({ player, profile: sections?.profile });
      },
      message: (actor, kind, bytes) => stubs.get(actor)?.message(kind, bytes),
      up: (actor) => stubs.get(actor)?.up(),
      down: (actor, why) => stubs.get(actor)?.down(why),
      stubEnded: (actor, message) => stubs.get(actor)?.end(message),
      ended: end,
    };

    // A page that is not framed by one that plays it has ended before anything could be sent,
    // though it is told so only once `join` has returned, as it is told everything.
    if (transport.unjoinable) {
      over = { message: transport.unjoinable };
      queueMicrotask(() => {
        if (ended) ended({ message: transport.unjoinable });
      });
    } else {
      transport.join(listener);
    }

    function open(type, key, handlers) {
      if (typeof type !== "string" || !TYPE.test(type)) {
        throw new TypeError(
          "jamfox: open takes an actor's type, as jamfox.toml names it: 1 to 40 of a-z, 0-9 and " +
            "-, starting with a letter or digit",
        );
      }
      if (typeof key !== "string" || !KEY.test(key)) {
        throw new TypeError(
          "jamfox: open takes an actor's key, 1 to 64 of A-Z, a-z, 0-9, - and _: a string, or " +
            "jamfox.key(value) for a key its type writes as JSON",
        );
      }
      const actor = `actor/${type}.${key}`;
      const held = stubs.get(actor);
      if (held !== undefined) return held.api;
      // As the servers bound it: a page that opened more would be ended.
      if (stubs.size >= STUB_LIMIT) {
        throw new Error(
          `jamfox: a page holds at most ${STUB_LIMIT} stubs at once; close one first`,
        );
      }
      const stub = made(actor, checked(handlers, OPEN, "open"));
      stubs.set(actor, stub);
      if (!over) transport.open(actor);
      return stub.api;
    }

    // A stub to `actor`, with the handlers the page gave it.
    function made(actor, { on = {}, connection, ended: stubEnded }) {
      if (typeof on !== "object" || on === null) {
        throw new TypeError("jamfox: `on` maps each message kind to the function that handles it");
      }
      for (const [kind, handler] of Object.entries(on)) {
        if (typeof handler !== "function") {
          throw new TypeError(`jamfox: the handler for ${kind} is not a function`);
        }
      }
      // Set once the stub has ended for good, or the page has closed it.
      let gone = null;
      // The state and the actor's trouble last reported, and the trouble the stub is down for now:
      // the outer page's code and sentence when it is the actor's, and undefined when it is the
      // network's.
      let reported = null;
      let trouble;
      let waiting;
      const report = (state, why) => {
        if (
          reported !== null &&
          reported.state === state &&
          reported.code === why?.code &&
          reported.message === why?.message
        )
          return;
        reported = { state, code: why?.code, message: why?.message };
        if (!connection) return;
        if (why === undefined) connection(state);
        else connection(state, why);
      };
      const stop = () => {
        clearTimeout(waiting);
        waiting = undefined;
      };
      const stub = {
        message(kind, bytes) {
          if (over || gone || !Object.hasOwn(on, kind)) return;
          let payload;
          try {
            payload = decode(bytes);
          } catch (error) {
            console.error(`jamfox: a ${kind} message does not decode, so it was skipped:`, error);
            return;
          }
          on[kind](payload);
        },
        up() {
          if (over || gone) return;
          stop();
          report("open");
        },
        // Said again for each socket that does not open, which leaves the wait where it began, and
        // for each time the actor cannot run, the latest trouble being the one reported. A stub
        // reported reconnecting already is reported again only when the trouble is another.
        down(why) {
          if (over || gone) return;
          trouble = why;
          if (reported?.state === "reconnecting") report("reconnecting", trouble);
          else if (waiting === undefined) {
            waiting = setTimeout(() => report("reconnecting", trouble), PATIENCE_MS);
          }
        },
        end(message) {
          if (over || gone) return;
          gone = { message, final: true };
          stop();
          stubs.delete(actor);
          if (stubEnded) stubEnded({ message });
        },
        stop,
      };
      async function send(kind, value) {
        if (typeof kind !== "string" || kind === "") {
          throw new TypeError("jamfox: send takes a command's kind, as a non-empty string");
        }
        if (over) throw new SendFailed(over.message);
        if (gone) throw new SendFailed(gone.message);
        const body = encode(value === undefined ? null : value);
        const outcome = await transport.send(actor, kind, body);
        if (outcome.ok) return;
        if (outcome.refused instanceof Uint8Array) throw new Refused(reasonOf(outcome.refused));
        if (outcome.final) end(outcome.message);
        else if (outcome.gone) stub.end(outcome.message);
        throw new SendFailed(outcome.message);
      }
      function close() {
        if (over || gone) return;
        gone = { message: "This stub has been closed." };
        stop();
        stubs.delete(actor);
        transport.close(actor);
      }
      stub.api = Object.freeze({ send, close });
      return stub;
    }

    return Object.freeze({ open });
  }

  // A refusal's reason, from its bytes: the value they hold, or else the bytes themselves, so that
  // a refusal always reaches the page as one.
  function reasonOf(bytes) {
    try {
      return decode(bytes);
    } catch {
      return bytes;
    }
  }

  // MessagePack (msgpack.org), as the jamfox SDK writes and reads a game's values.
  //
  // `encode` takes plain data: null, booleans, numbers, strings, arrays, objects whose prototype is
  // Object's or null, Uint8Arrays, which are bytes, and BigInts in the range of 64 bits. A member
  // or an element that is undefined is left out of an object and is null in an array, as JSON
  // writes them. Anything else, a Date, a Map or an instance of a class, is a TypeError, rather than
  // whatever JSON would have made of it. A number that is a whole number a double holds exactly is
  // an integer, and any other a 64-bit float, NaN and the infinities included.
  //
  // `decode` gives plain data back: an integer beyond 2^53 is the nearest double, as JSON gives it;
  // bytes are a Uint8Array; and a map is an object when every key is a string or a number, a number
  // becoming its text as JSON's would be, and a Map otherwise, so that nothing is lost. An
  // extension, which no jamfox SDK writes, is refused, and so are bytes left over after the value.
  const DEPTH = 512;

  function encode(value) {
    const out = new Writer();
    write(out, value, 0);
    return out.done();
  }

  class Writer {
    constructor() {
      this.bytes = new Uint8Array(64);
      this.view = new DataView(this.bytes.buffer);
      this.at = 0;
    }
    room(n) {
      if (this.at + n <= this.bytes.length) return;
      const bigger = new Uint8Array(Math.max(this.bytes.length * 2, this.at + n));
      bigger.set(this.bytes.subarray(0, this.at));
      this.bytes = bigger;
      this.view = new DataView(bigger.buffer);
    }
    byte(b) {
      this.room(1);
      this.bytes[this.at++] = b;
    }
    // A marker, then `n` in `size` bytes, big-endian, as MessagePack writes every number.
    head(marker, size, n) {
      this.room(1 + size);
      this.bytes[this.at++] = marker;
      if (size === 1) this.view.setUint8(this.at, n);
      else if (size === 2) this.view.setUint16(this.at, n);
      else if (size === 4) this.view.setUint32(this.at, n);
      this.at += size;
    }
    raw(bytes) {
      this.room(bytes.length);
      this.bytes.set(bytes, this.at);
      this.at += bytes.length;
    }
    done() {
      return this.bytes.slice(0, this.at);
    }
  }

  // A length for a str, bin, array or map: the marker for 8, 16 and 32 bits, after `fix`, the
  // marker of the short form, when there is one, and `most`, the most it holds.
  function length(out, n, fix, most, markers) {
    if (fix !== null && n <= most) out.byte(fix | n);
    else if (markers[0] !== null && n < 0x100) out.head(markers[0], 1, n);
    else if (n < 0x10000) out.head(markers[1], 2, n);
    else out.head(markers[2], 4, n);
  }

  function write(out, value, depth) {
    if (depth > DEPTH) throw new TypeError("jamfox: send takes data no deeper than 512 levels");
    switch (typeof value) {
      case "boolean":
        return out.byte(value ? 0xc3 : 0xc2);
      case "number":
        return number(out, value);
      case "bigint":
        return bigint(out, value);
      case "string": {
        const bytes = encoder.encode(value);
        length(out, bytes.length, 0xa0, 31, [0xd9, 0xda, 0xdb]);
        return out.raw(bytes);
      }
      case "object":
        if (value === null) return out.byte(0xc0);
        if (bytesOf(value)) {
          length(out, value.length, null, 0, [0xc4, 0xc5, 0xc6]);
          return out.raw(value);
        }
        if (Array.isArray(value)) {
          length(out, value.length, 0x90, 15, [null, 0xdc, 0xdd]);
          for (const element of value) {
            write(out, element === undefined ? null : element, depth + 1);
          }
          return;
        }
        if (plain(value)) {
          const members = Object.entries(value).filter(([, member]) => member !== undefined);
          length(out, members.length, 0x80, 15, [null, 0xde, 0xdf]);
          for (const [name, member] of members) {
            write(out, name, depth + 1);
            write(out, member, depth + 1);
          }
          return;
        }
    }
    throw new TypeError(
      `jamfox: send takes plain data (objects, arrays, strings, numbers, booleans, null, ` +
        `Uint8Arrays and BigInts), and this is ${describe(value)}`,
    );
  }

  // Whether `value` is an object made as `{}` makes one, or with no prototype, from this frame or
  // another: its prototype is null, or an Object.prototype, whose own prototype is null.
  function plain(value) {
    const prototype = Object.getPrototypeOf(value);
    return prototype === null || Object.getPrototypeOf(prototype) === null;
  }

  // Whether `value` is a Uint8Array, from this frame or another.
  function bytesOf(value) {
    return (
      ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === "[object Uint8Array]"
    );
  }

  function describe(value) {
    if (typeof value !== "object") return `a ${typeof value}`;
    return `a ${value.constructor?.name ?? "object with no constructor"}`;
  }

  function number(out, n) {
    if (Number.isSafeInteger(n)) {
      if (n >= 0) {
        if (n < 0x80) return out.byte(n);
        if (n < 0x100) return out.head(0xcc, 1, n);
        if (n < 0x10000) return out.head(0xcd, 2, n);
        if (n < 0x100000000) return out.head(0xce, 4, n);
        return bigint(out, BigInt(n));
      }
      if (n >= -32) return out.byte(n & 0xff);
      if (n >= -0x80) return int(out, 0xd0, 1, n);
      if (n >= -0x8000) return int(out, 0xd1, 2, n);
      if (n >= -0x80000000) return int(out, 0xd2, 4, n);
      return bigint(out, BigInt(n));
    }
    out.room(9);
    out.bytes[out.at++] = 0xcb;
    out.view.setFloat64(out.at, n);
    out.at += 8;
  }

  function int(out, marker, size, n) {
    out.room(1 + size);
    out.bytes[out.at++] = marker;
    if (size === 1) out.view.setInt8(out.at, n);
    else if (size === 2) out.view.setInt16(out.at, n);
    else out.view.setInt32(out.at, n);
    out.at += size;
  }

  function bigint(out, n) {
    if (n >= 0n && n < 1n << 64n) {
      out.room(9);
      out.bytes[out.at++] = 0xcf;
      out.view.setBigUint64(out.at, n);
    } else if (n < 0n && n >= -(1n << 63n)) {
      out.room(9);
      out.bytes[out.at++] = 0xd3;
      out.view.setBigInt64(out.at, n);
    } else {
      throw new TypeError("jamfox: send takes a BigInt that 64 bits hold");
    }
    out.at += 8;
  }

  function decode(bytes) {
    if (bytes.length === 0) return null;
    const r = new Reader(bytes);
    const value = r.value(0);
    if (r.at !== bytes.length) {
      throw new Error(`${bytes.length - r.at} bytes are left over after the value`);
    }
    return value;
  }

  class Reader {
    constructor(bytes) {
      this.bytes = bytes;
      this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      this.at = 0;
    }

    // Moves past `n` bytes, returning where they begin.
    skip(n) {
      const at = this.at;
      if (at + n > this.bytes.length) throw new Error("the value is cut short");
      this.at = at + n;
      return at;
    }

    value(depth) {
      if (depth > DEPTH) throw new Error("the value is more than 512 levels deep");
      const view = this.view;
      const marker = this.bytes[this.skip(1)];
      if (marker < 0x80) return marker;
      if (marker < 0x90) return this.map(marker & 0x0f, depth);
      if (marker < 0xa0) return this.array(marker & 0x0f, depth);
      if (marker < 0xc0) return this.text(marker & 0x1f);
      if (marker >= 0xe0) return marker - 0x100;
      switch (marker) {
        case 0xc0:
          return null;
        case 0xc2:
          return false;
        case 0xc3:
          return true;
        case 0xc4:
          return this.bin(this.bytes[this.skip(1)]);
        case 0xc5:
          return this.bin(view.getUint16(this.skip(2)));
        case 0xc6:
          return this.bin(view.getUint32(this.skip(4)));
        case 0xca:
          return view.getFloat32(this.skip(4));
        case 0xcb:
          return view.getFloat64(this.skip(8));
        case 0xcc:
          return this.bytes[this.skip(1)];
        case 0xcd:
          return view.getUint16(this.skip(2));
        case 0xce:
          return view.getUint32(this.skip(4));
        case 0xcf:
          return Number(view.getBigUint64(this.skip(8)));
        case 0xd0:
          return view.getInt8(this.skip(1));
        case 0xd1:
          return view.getInt16(this.skip(2));
        case 0xd2:
          return view.getInt32(this.skip(4));
        case 0xd3:
          return Number(view.getBigInt64(this.skip(8)));
        case 0xd9:
          return this.text(this.bytes[this.skip(1)]);
        case 0xda:
          return this.text(view.getUint16(this.skip(2)));
        case 0xdb:
          return this.text(view.getUint32(this.skip(4)));
        case 0xdc:
          return this.array(view.getUint16(this.skip(2)), depth);
        case 0xdd:
          return this.array(view.getUint32(this.skip(4)), depth);
        case 0xde:
          return this.map(view.getUint16(this.skip(2)), depth);
        case 0xdf:
          return this.map(view.getUint32(this.skip(4)), depth);
      }
      throw new Error(
        marker === 0xc1
          ? "the byte 0xc1 begins no value"
          : `an extension (0x${marker.toString(16)}), which no jamfox SDK writes`,
      );
    }

    // A string of `n` bytes. A short one of ASCII alone, as names and most words are, is read
    // here, which is many times quicker than asking the TextDecoder for it.
    text(n) {
      const at = this.skip(n);
      const bytes = this.bytes;
      if (n <= SHORT) {
        let ascii = "";
        for (let i = at; i < at + n; i++) {
          const byte = bytes[i];
          if (byte >= 0x80) return utf8.decode(bytes.subarray(at, at + n));
          ascii += String.fromCharCode(byte);
        }
        return ascii;
      }
      return utf8.decode(bytes.subarray(at, at + n));
    }

    bin(n) {
      const at = this.skip(n);
      return this.bytes.slice(at, at + n);
    }

    array(n, depth) {
      const elements = new Array(n);
      for (let i = 0; i < n; i++) elements[i] = this.value(depth + 1);
      return elements;
    }

    // A map: an object when every key is a string or a number, and otherwise a Map of the keys as
    // they were written, so that no key is turned into text unless all of them are.
    map(n, depth) {
      const entries = new Array(n);
      let named = true;
      for (let i = 0; i < n; i++) {
        const name = this.value(depth + 1);
        named &&= typeof name === "string" || typeof name === "number";
        entries[i] = [name, this.value(depth + 1)];
      }
      if (!named) return new Map(entries);
      const object = {};
      for (const [name, member] of entries) {
        // As JSON.parse makes one: "__proto__" is a member like any other, not the prototype.
        if (name === "__proto__") {
          Object.defineProperty(object, name, {
            value: member,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        } else {
          object[name] = member;
        }
      }
      return object;
    }
  }

  // The longest string read without the TextDecoder.
  const SHORT = 32;

  // What `join` and `open` take. A name either does not know is refused rather than ignored: a page
  // still passing an option a client before this one took would otherwise join, and never hear
  // what it waits for.
  const JOIN = ["joined", "ended"];
  const OPEN = ["on", "connection", "ended"];

  function checked(options, names, call) {
    const given = options || {};
    for (const name of Object.keys(given)) {
      if (!names.includes(name)) {
        const taken = names.join(", ").replace(/, ([^,]*)$/, " and $1");
        throw new TypeError(`jamfox: ${call} takes no \`${name}\`; it takes ${taken}`);
      }
    }
    for (const name of names) {
      if (name === "on") continue;
      if (given[name] !== undefined && typeof given[name] !== "function") {
        throw new TypeError(`jamfox: \`${name}\` is not a function`);
      }
    }
    return given;
  }

  // The outer page that plays this one, when there is one.
  function choose() {
    if (window.parent === window) {
      return unjoinable(
        "This is a game's page, which plays inside the page that holds its connection: open " +
          "the game from its link, or under jamfox serve, from its address.",
      );
    }
    return relayed(window.parent);
  }

  // A page that cannot join: a transport with nothing to open, which says why.
  function unjoinable(why) {
    return { unjoinable: why, close() {}, end() {} };
  }

  // The outer page, over a port of this document's own, which it hands over as it asks to join. It
  // is told who it plays as, with the player's document, before anything an actor sends, and may
  // be told again, with the document as it is then; it is told what each actor the page holds a
  // stub to sends, and how each stub is; and each command it sends, under an id of this
  // document's, is answered once with what came of it. A message of a type this half has no word
  // for is passed over, so an outer page that says more than this client knows breaks no game's
  // page. The ask goes to whatever holds the frame, since the frame's origin is opaque, and holds
  // nothing a game should not see. Everything after goes by the port, which only the page holding
  // the other end answers on, which reads a command only once it has the ask, and which closes it
  // once another document in the frame joins or this one leaves: so a game that loads again, or
  // goes to another of its pages, hears nothing meant for the document before it.
  function relayed(outer) {
    const { port1: port, port2: theirs } = new MessageChannel();
    const answers = new Map();
    let sent = 0;
    let listener = null;
    let closed = false;

    port.onmessage = (event) => {
      if (closed) return;
      const said = event.data;
      if (said === null || typeof said !== "object") return;
      switch (said.type) {
        case "joined":
          listener?.joined(String(said.player), said.document);
          break;
        case "message":
          if (!(said.data instanceof Uint8Array)) break;
          listener?.message(String(said.actor), String(said.kind), said.data);
          break;
        case "up":
          listener?.up(String(said.actor));
          break;
        // With `why` when the actor cannot run just now, and without when the stub is down for the
        // network, or the actor is busy.
        case "down":
          listener?.down(String(said.actor), troubleOf(said.why));
          break;
        case "ended":
          // For one stub when it names an actor, and for the whole game when it names none.
          if (typeof said.actor === "string") {
            listener?.stubEnded(said.actor, String(said.message));
          } else {
            listener?.ended(String(said.message));
          }
          break;
        // Each command is answered once; an answer to an id that is not waiting, one answered
        // already or never sent, is passed over.
        case "sent": {
          const answered = answers.get(said.id);
          if (answered === undefined) break;
          answers.delete(said.id);
          const outcome = said.outcome;
          answered(outcome !== null && typeof outcome === "object" ? outcome : UNREADABLE);
          break;
        }
      }
    };

    return {
      join(listening) {
        listener = listening;
        outer.postMessage({ jamfox: { type: "join" } }, "*", [theirs]);
        // A document going for good says so, and its connection goes with it, which nothing the
        // outer page sees of the frame could tell it for sure: to a page of the game's that does
        // not play, say. One the browser keeps to show again, going back, says nothing, and is
        // still playing if it comes back.
        addEventListener("pagehide", (event) => {
          if (!event.persisted && !closed) port.postMessage({ type: "leave" });
        });
      },
      // Opens a stub to `actor`.
      open(actor) {
        if (!closed) port.postMessage({ type: "open", actor });
      },
      // Resolves with what came of the command. `body`'s bytes are handed over rather than
      // copied: they are nobody else's.
      send(actor, kind, body) {
        sent += 1;
        const id = sent;
        return new Promise((answered) => {
          answers.set(id, answered);
          port.postMessage({ type: "send", id, actor, kind, body }, [body.buffer]);
        });
      },
      // Closes the stub to `actor`.
      close(actor) {
        if (!closed) port.postMessage({ type: "close", actor });
      },
      // Closes the whole connection, failing each command still waiting with `message`, the
      // sentence the game ended with, which every later send is failed with too.
      end(message) {
        closed = true;
        port.close();
        for (const answered of answers.values()) answered({ ok: false, message });
        answers.clear();
      },
    };
  }

  // An answer that is not an object, which no outer page sends: a failure, so that the command's
  // `send` settles all the same.
  const UNREADABLE = Object.freeze({
    ok: false,
    message:
      "The page that plays this game answered this command in a way this client cannot read.",
  });

  // The actor's trouble, as the outer page says it: an object of this client's own holding its
  // code and its sentence, or undefined when it has no string for either.
  function troubleOf(why) {
    if (why === null || typeof why !== "object") return undefined;
    if (typeof why.code !== "string" || typeof why.message !== "string") return undefined;
    return Object.freeze({ code: why.code, message: why.message });
  }

  // What a key is on the wire.
  const KEY = /^[A-Za-z0-9_-]{1,64}$/;

  // What an actor type's name is: a slug, as jamfox.toml has it, the platform's rule for an actor
  // type's name, copied here, since a page loads nothing else of Jamfox's.
  const TYPE = /^[a-z0-9][a-z0-9-]{0,39}$/;

  // A member name JavaScript may order before every other, whatever order it was written in: an
  // array index is one, and every name of a whole number is refused, which takes them all in.
  const NUMBERED = /^(0|[1-9][0-9]*)$/;

  // The key an actor type that writes its keys as JSON (`key json` in the SDK's actor_types!)
  // writes for `value`: base64url, unpadded, of its JSON, as the SDK writes it. An integer is
  // written as JavaScript writes it, so a number that is not a safe integer, one beyond 2^53 or
  // with a fraction, is refused: JavaScript would write it as another number than the Rust type
  // does, or as a float, which a key does not hold. An object's members go in the order the page
  // wrote them, which must be the order of the Rust struct's fields. JavaScript puts members named
  // by whole numbers first, in numeric order, whatever order they were written in, so an object
  // with one would name another actor than the Rust struct does; it is refused.
  function key(value) {
    const json = JSON.stringify(value, (_, member) => {
      if (typeof member === "number" && !Number.isSafeInteger(member)) {
        throw new TypeError(
          `jamfox: key cannot write ${member}: a key holds only integers from -(2^53 - 1) to ` +
            "2^53 - 1, which JavaScript writes as the Rust type does, and no float",
        );
      }
      if (member !== null && typeof member === "object" && !Array.isArray(member)) {
        const numbered = Object.keys(member).find((name) => NUMBERED.test(name));
        if (numbered !== undefined) {
          throw new TypeError(
            `jamfox: key cannot write an object with a member named ${JSON.stringify(numbered)}: ` +
              "JavaScript puts members named by whole numbers before the rest, whatever order " +
              "they were written in, so the key would not be the one the Rust type writes",
          );
        }
      }
      return member;
    });
    if (json === undefined) throw new TypeError("jamfox: key takes a value JSON can write");
    let binary = "";
    for (const byte of new TextEncoder().encode(json)) binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  }

  globalThis.jamfox = Object.freeze({ join, key, SendFailed, Refused });
})();
