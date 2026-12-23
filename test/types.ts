// Uses every declaration in client.d.ts as a game's page written in TypeScript would, so that
// `tsc --noEmit --strict` checks that the declarations hold together, take what a page writes
// without a cast, and still refuse what is wrong: each line after a `@ts-expect-error` must fail
// to type-check, or the check fails. It is type-checked, never run. types.js does the same for a
// page written in JavaScript.

/// <reference path="../client.d.ts" />

// The messages and commands of a game, as its page declares them.
type Scene = { dice: number[]; rolledBy: string | null };
type Roll = { dice: string; seed: bigint; raw: Uint8Array; gone?: undefined };

function show(text: string): void {
  console.log(text);
}

function draw(scene: Scene): void {
  show(`${scene.dice.join(", ")} by ${scene.rolledBy ?? "nobody"}`);
}

const world: jamfox.World = jamfox.join({
  joined: ({ player }) => show(player),
  ended: ({ message }) => show(message),
});

const table: jamfox.Stub = world.open("table", jamfox.key([4, 7]), {
  on: {
    // A handler takes its payload as the type the page knows the actor sends, a function declared
    // elsewhere among them,
    Scene: draw,
    // or destructures it in place,
    Rolled: ({ dice, rolledBy }: Scene) => show(`${dice.length} dice by ${rolledBy}`),
    // or takes it as it is, a jamfox.Value, and looks at it,
    Note: (note: jamfox.Value) => {
      if (typeof note === "string") show(note);
    },
    // or reads it with no type given.
    Left: ({ player }) => show(player),
  },
  replied: ({ id, kind, payload }) => {
    // A refusal's reason, a sentence from this game's actors.
    if (kind === "Refused") show(`${id}: ${payload}`);
  },
  connection: (state: jamfox.ConnectionState) => {
    if (state === "reconnecting") show("reconnecting");
  },
  ended: ({ message }) => show(message),
});

async function play(): Promise<number> {
  const bytes: jamfox.Sendable = new Uint8Array([0, 255]);
  const roll: Roll = { dice: "2d6", seed: 7n, raw: bytes, gone: undefined };
  try {
    return await table.send("Roll", roll);
  } catch (error) {
    if (error instanceof jamfox.SendFailed) show(`${error.name}: ${error.message}`);
    throw error;
  } finally {
    table.close();
  }
}

void play();

// What must still fail.

world.open("table", "main", {
  // @ts-expect-error an option open does not take
  reply: () => {},
});

world.open("table", "main", {
  // @ts-expect-error a handler that is not a function
  on: { Scene: "draw" },
});

world.open("table", "main", {
  // @ts-expect-error a handler that needs more than the payload
  on: { Scene: (scene: Scene, also: number) => show(`${scene.dice} ${also}`) },
});

world.open("table", "main", {
  // @ts-expect-error a reply's id is a number
  replied: ({ id }: { id: string }) => show(id),
});

world.open("table", "main", {
  // @ts-expect-error no such state
  connection: (state) => state === "closed",
});

world.open("table", "main", {
  // @ts-expect-error an ended stub is told a message, not a reason
  ended: ({ reason }) => show(reason),
});

jamfox.join({
  // @ts-expect-error an option join does not take
  open: () => {},
});

// @ts-expect-error a type is a string
world.open(7, "main");

async function wrong(): Promise<void> {
  // @ts-expect-error a kind is a string
  await table.send(7, null);
  // @ts-expect-error a Date is not plain data
  await table.send("Roll", new Date());
  // @ts-expect-error nor is a Map
  await table.send("Roll", new Map([["dice", "2d6"]]));
  // @ts-expect-error nor a function
  await table.send("Roll", () => "2d6");
  class Dice {
    constructor(readonly count: number) {}
    roll(): number {
      return this.count;
    }
  }
  // @ts-expect-error nor a class instance
  await table.send("Roll", new Dice(2));
  interface Move {
    from: string;
    to: string;
  }
  const move: Move = { from: "e2", to: "e4" };
  // @ts-expect-error nor, today, a value typed by an interface: declare the type with `type`
  await table.send("Move", move);
  // @ts-expect-error send resolves with the command's id, a number
  const id: string = await table.send("Roll", null);
  show(id);
}

void wrong;
