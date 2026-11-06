// The jamfox browser client: how a game's page reaches its world. Both jamfox-gameserver and
// `jamfox serve` serve it at /_jamfox/client.js, so one page works under either.
//
//   const world = jamfox.join({
//     joined: ({ player }) => …,             // who this page plays as, before anything else
//     ended: ({ message }) => …,             // for good, with a sentence for the player
//   });
//   const match = world.open("match", "main", { // a stub to the world's actor of type `match`
//                                              // whose key is `main`; jamfox.key([4, 7]) writes
//                                              // a key its type writes as JSON
//     on: { Board: (board) => draw(board) }, // the actor's message kinds, decoded
//     replied: ({ id, kind, payload }) => …, // the actor's reply to one of this page's commands
//     connection: (state) => …,              // "open", or "reconnecting", for this stub
//     ended: ({ message }) => …,             // for good: the game has no such actor
//   });
//
//   // Resolves with the command's id once the actor has handled it; rejects with a
//   // jamfox.SendFailed otherwise.
//   const id = await match.send("Move", { from: "e2", to: "e4" });
//   match.close();
//
// A page reaches an actor of its world only through a stub to it, which `open` opens, waking the
// actor or making it, and the actor hears the player arrive. Opening a stub the page holds gives it
// back as it is, its handlers unchanged. `close` closes it, and the actor hears the player leave;
// the commands it had sent with no reply yet wait for the next `open`. The platform may close a
// stub for now, when its actor cannot run just now or is too busy to take a command, and opens it
// again by itself after a wait, reporting it "reconnecting" meanwhile.
//
// Each command this page sends carries its id as its meta, which the actor echoes in whatever it
// sends as a reply to that command; so a message that comes back with one of this page's ids is a
// reply, and goes to its stub's `replied` with that id, and any other message goes to its kind's
// handler in its stub's `on`. A reply's `payload` is the value the actor sent, or its bytes when
// they do not decode, so a reply always reaches the page. An actor built with the jamfox SDK
// replies to a command it refuses with a reply of kind "Refused", which names the command's kind
// beside the reason, so that an actor refused by another can say what was refused; a page knows its
// own commands by their ids, so its payload here is the reason alone: a string for a sentence and
// an object for a struct, though it can be any value, null among them.
//
// Payloads are MessagePack both ways, as the jamfox SDK writes and reads them (MessagePack, below):
// a message is decoded into plain values before its handler sees it, and `send` encodes the value
// it is given, which must be plain data. The game has handled a command it refused as much as one it carried out, and `send`
// resolved for both, so that reply is the page's one sign that the command did nothing. A reply
// that comes to a stub that gave no `replied` is dropped, never handed to `on`: whether a message
// is a reply is what was sent, not which callbacks a page has.
//
// An id is this document's: a game's page that loads again starts counting afresh. So the meta
// holds a tag chosen at random as the document loads, then the id, and only a reply that carries
// this document's tag is taken as one; a reply to a command an earlier document sent, which may
// arrive after this one has joined, goes to `on` as any message that is no reply of this page's.
//
// A game's page runs in a frame sandboxed to an origin of its own, with no cookies and no storage,
// inside the page that plays it: the site's, or `jamfox serve`'s. That outer page holds the
// connection to the world, and whatever proves who the player is, and relays everything between
// the world and this page by postMessage (frame.js is its half). So this page never holds a
// ticket, and never reaches a server itself. A payload and a meta cross the relay as bytes, as the
// actor wrote them or will read them, in both directions; that a payload is MessagePack, and a meta
// an id, is this half's to say, so a client for another encoding is another of this file, and
// nothing of the outer page's changes.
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

  // A command's meta: this document's tag, then the command's id, each four bytes, big-endian.
  const META_LENGTH = 8;
  const TAG = crypto.getRandomValues(new Uint32Array(1))[0];

  const encoder = new TextEncoder();
  const utf8 = new TextDecoder("utf-8", { fatal: true });

  let joining = false;

  // Why `send` failed: the game failed on the command, or it was not taken, for a reason that would
  // hold however often it was sent, or the game or the stub ended first, or the page closed the
  // stub. A command the game failed on may still have done part of its work, which the game
  // committed before it failed; whether to try it again is the player's to say. Its message is the
  // server's sentence, or the client's. A connection that goes, or an actor too busy to take a
  // command just now, is no failure: the command is kept, and sent again by itself once the stub is
  // open again, under the number it went with, which the game runs once however often it comes, and
  // `send` settles once the game has handled it. Not called "refused", which is the word for the
  // game's own refusal of a command it was given.
  class SendFailed extends Error {
    constructor(message) {
      super(message);
      this.name = "SendFailed";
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
      joined(player) {
        if (over || !joined) return;
        joined({ player });
      },
      message: (actor, kind, bytes) => stubs.get(actor)?.message(kind, bytes),
      replied: (actor, id, kind, bytes) => stubs.get(actor)?.replied(id, kind, bytes),
      up: (actor) => stubs.get(actor)?.up(),
      down: (actor) => stubs.get(actor)?.down(),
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
    function made(actor, { on = {}, replied, connection, ended: stubEnded }) {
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
      let reported = null;
      let waiting;
      const report = (state) => {
        if (reported === state) return;
        reported = state;
        if (connection) connection(state);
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
            payload = decode(kind === REFUSED ? reasonOf(bytes) : bytes);
          } catch (error) {
            console.error(`jamfox: a ${kind} message does not decode, so it was skipped:`, error);
            return;
          }
          on[kind](payload);
        },
        replied(id, kind, bytes) {
          if (over || gone || !replied) return;
          replied({ id, kind, payload: valueOf(kind, bytes) });
        },
        up() {
          if (over || gone) return;
          stop();
          report("open");
        },
        // Said again for each socket that does not open, which leaves the wait where it began.
        down() {
          if (over || gone || waiting !== undefined) return;
          waiting = setTimeout(() => report("reconnecting"), PATIENCE_MS);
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
        const { id, outcome } = await transport.send(actor, kind, body);
        if (outcome.ok) return id;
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

  // The kind a refusal comes back as.
  const REFUSED = "Refused";

  // A reply's payload, from its bytes: the value they hold, a refusal's reason for a refusal, or
  // else the bytes themselves, so that a reply always reaches the page.
  function valueOf(kind, bytes) {
    try {
      return decode(kind === REFUSED ? reasonOf(bytes) : bytes);
    } catch {
      return bytes;
    }
  }

  // A refusal's reason, from the payload every SDK writes: the refused kind and the reason, each
  // after its length, four bytes little-endian, as the runtime's own fields are, which
  // the jamfox:v0 contract has every SDK write. The kind is for an actor; a page knows its commands by their ids. What
  // follows the reason is passed over, as a field a later SDK appends would be.
  function reasonOf(bytes) {
    const read = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 0;
    const field = () => {
      if (at + 4 > bytes.length) throw new Error("a refusal is cut short");
      const length = read.getUint32(at, true);
      if (at + 4 + length > bytes.length) throw new Error("a refusal is cut short");
      at += 4 + length;
      return bytes.subarray(at - length, at);
    };
    field();
    return field();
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
  const OPEN = ["on", "replied", "connection", "ended"];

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
  // is told who it plays as before anything else; then what each actor the page holds a stub to
  // sends, and how each stub is; and each command it sends, with its id as its meta, is answered
  // with what came of it. The ask goes to whatever holds the frame, since the frame's origin is
  // opaque, and holds nothing a game should not see. Everything after goes by the port, which only
  // the page holding the other end answers on, which reads a command only once it has the ask, and
  // which closes it once another document in the frame joins or this one leaves: so a game that
  // loads again, or goes to another of its pages, hears nothing meant for the document before it.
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
          listener?.joined(String(said.player));
          break;
        case "message": {
          if (!(said.data instanceof Uint8Array)) break;
          const actor = String(said.actor);
          const id = replyTo(said.meta);
          if (id === null) listener?.message(actor, String(said.kind), said.data);
          else listener?.replied(actor, id, String(said.kind), said.data);
          break;
        }
        case "up":
          listener?.up(String(said.actor));
          break;
        case "down":
          listener?.down(String(said.actor));
          break;
        case "ended":
          // For one stub when it names an actor, and for the whole game when it names none.
          if (typeof said.actor === "string") {
            listener?.stubEnded(said.actor, String(said.message));
          } else {
            listener?.ended(String(said.message));
          }
          break;
        case "sent": {
          const answered = answers.get(said.id);
          answers.delete(said.id);
          answered?.(said.outcome);
          break;
        }
      }
    };

    // The id of the command this document sent that a message with `meta` replies to, or null
    // when it replies to none: one that carries this document's tag, and an id it has given out.
    // A reply can come only once its command was sent, by which time the count includes it.
    function replyTo(meta) {
      if (!(meta instanceof Uint8Array) || meta.length !== META_LENGTH) return null;
      const read = new DataView(meta.buffer, meta.byteOffset, meta.byteLength);
      const id = read.getUint32(4);
      if (read.getUint32(0) !== TAG || id < 1 || id > sent) return null;
      return id;
    }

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
      // Resolves with the command's id and what came of it. `body`'s bytes, and the meta's, are
      // handed over rather than copied: they are nobody else's.
      send(actor, kind, body) {
        sent += 1;
        const id = sent;
        const meta = new Uint8Array(META_LENGTH);
        const write = new DataView(meta.buffer);
        write.setUint32(0, TAG);
        write.setUint32(4, id);
        return new Promise((answered) => {
          answers.set(id, (outcome) => answered({ id, outcome }));
          port.postMessage({ type: "send", id, actor, kind, body, meta }, [
            body.buffer,
            meta.buffer,
          ]);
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

  // What a key is on the wire.
  const KEY = /^[A-Za-z0-9_-]{1,64}$/;

  // What an actor type's name is: a slug, as jamfox.toml has it, the platform's rule for an actor
  // type's name, copied here, since a page loads nothing of the runtime's.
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

  globalThis.jamfox = Object.freeze({ join, key, SendFailed });
})();
