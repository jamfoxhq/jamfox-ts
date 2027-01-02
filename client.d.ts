// The types of client.js, the game's half of the jamfox browser client, for a game's page written
// in TypeScript. client.js is a classic script that defines the global `jamfox`, so these are
// global declarations: a page names them as `jamfox.World`, `jamfox.Stub` and so on.

declare namespace jamfox {
  // What a stub's `connection` is told: the server has taken the stub, first or again; or it has
  // been down for a few seconds and is being opened again. Never the same twice in a row, unless
  // the `why` that comes with it is another.
  type ConnectionState = "open" | "reconnecting";

  // A value a handler is given, decoded from MessagePack: an integer beyond 2^53 is the nearest
  // double, bytes are a Uint8Array, and a map is an object when every key is a string or a number,
  // and a Map otherwise. Handlers are given it typed `any`, not `Value`: the client cannot know
  // which shape an actor sends, the page does, so a handler may take its payload as the type it
  // expects, `(view: View) => …` in TypeScript or `({ you, seats }) => …` in JavaScript, without a
  // cast. Nothing checks that the actor sent that shape.
  type Value =
    | null
    | boolean
    | number
    | string
    | Uint8Array
    | Value[]
    | { [member: string]: Value }
    | Map<Value, Value>;

  // A value `send` takes: plain data. A member that is undefined is left out, and an element that
  // is undefined is null. Anything else, such as a Date, a Map or a class instance, makes `send`
  // reject with a TypeError. A value whose type is an interface is not taken, since TypeScript
  // gives an interface no index signature: declare a command's type with `type` rather than
  // `interface`.
  type Sendable =
    | null
    | undefined
    | boolean
    | number
    | bigint
    | string
    | Uint8Array
    | readonly Sendable[]
    | { readonly [member: string]: Sendable };

  // What the page is told of the player it plays as: their profile, as the game's actors are told
  // it when the player connects. More members may be added.
  interface Profile {
    // The player's handle: the public name they are known by, on Jamfox and in every game, which
    // is theirs alone on the platform and which they may change. It is what a page shows where it
    // would otherwise show their id. Its shape: 1 to 40 bytes, each a lowercase ASCII letter, a
    // digit or a hyphen, the first a letter or a digit. `jamfox serve` gives whatever it is told.
    handle: string;
  }

  interface JoinOptions {
    // Who this page plays as, before any message from an actor: the player's id and their profile.
    // It may be called again, with the same id and the profile as it is then, when the page's
    // connection is made again, normally because the profile changed; so it does nothing that must
    // happen once. A stub's `connection` and the world's `ended` can be called before it, or
    // without it.
    joined?: (joined: { player: string; profile: Profile }) => void;
    // The game is over, for good, with a sentence for the player.
    ended?: (ended: { message: string }) => void;
  }

  interface OpenOptions {
    // The actor's messages, by kind, each given its payload decoded, a `Value`. Every kind is a
    // message like any other.
    on?: { [kind: string]: (payload: any) => void };
    // How the stub is. `why` comes with "reconnecting" when the trouble is the actor's, which
    // cannot run just now: its `code` says which trouble, "cannot-start" today, and its `message`
    // is a sentence from Jamfox, to show the player. More codes may be added, so a page treats a
    // code it does not know as it treats "cannot-start". A stub down for the network, or for an
    // actor that is only busy, is given none.
    connection?: (state: ConnectionState, why?: { code: string; message: string }) => void;
    // The stub is closed for good: the game has no such actor, the actor ended, or its world has
    // no room for it.
    ended?: (ended: { message: string }) => void;
  }

  // The page's world, which it joined once.
  interface World {
    // A stub to the world's actor of type `type`, named as jamfox.toml names it, with key `key`,
    // 1 to 64 of A-Z, a-z, 0-9, - and _, or `jamfox.key(value)`. A stub the page holds is given
    // back as it is. Throws a TypeError for a type or a key that is none, or for an option it does
    // not take, and an Error past 16 stubs.
    open(type: string, key: string, handlers?: OpenOptions): Stub;
  }

  // A stub to one of the world's actors.
  interface Stub {
    // Resolves once the actor has taken the command. Rejects with a Refused when the game's code
    // refused it, with a SendFailed when it did not run, or a TypeError for a kind or a value it
    // cannot send.
    send(kind: string, value?: Sendable): Promise<void>;
    // Closes the stub. A command it had sent settles with what came of it, and one still held by
    // the client, unsent, rejects with a SendFailed.
    close(): void;
  }

  // Why `send` failed when the game's code refused the command. `reason` is the value the game
  // gave, decoded, a `Value`, or its bytes, a Uint8Array, when they do not decode; typed `any`, as
  // a handler's payload is. Its message is the reason when that is a string, and a sentence of the
  // client's otherwise.
  class Refused extends Error {
    name: "Refused";
    reason: any;
    constructor(reason: Value);
  }

  // Why `send` failed when the game's code did not refuse the command: the game could not read it
  // or failed on it, it was not taken for good, the game, the stub or the actor ended first, or the
  // page closed the stub before it was sent. Its message is a sentence.
  class SendFailed extends Error {
    name: "SendFailed";
    constructor(message: string);
  }

  // Joins the page's world. A page joins once, as it loads; a second `join` throws.
  function join(options?: JoinOptions): World;

  // The key an actor type that writes its keys as JSON writes for `value`: base64url, unpadded,
  // of its JSON. Throws a TypeError for a number that is not a safe integer, or an object with a
  // member named by a whole number, at any depth.
  function key(value: unknown): string;
}
