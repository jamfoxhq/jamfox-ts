// Uses every declaration in client.d.ts as a game's page would, so that `tsc --noEmit` checks the
// declarations hold together. It is type-checked, never run.

/// <reference path="../client.d.ts" />

const world: jamfox.World = jamfox.join({
  joined: ({ player }) => console.log(player),
  ended: ({ message }) => console.log(message),
});

const table: jamfox.Stub = world.open("table", jamfox.key([4, 7]), {
  on: {
    Scene: (scene: jamfox.Value) => console.log(scene),
  },
  replied: ({ id, kind, payload }) => {
    if (kind === "Refused") console.log(id, payload);
  },
  connection: (state: jamfox.ConnectionState) => {
    if (state === "reconnecting") console.log("reconnecting");
  },
  ended: ({ message }) => console.log(message),
});

async function play(): Promise<number> {
  const bytes: jamfox.Sendable = new Uint8Array([0, 255]);
  try {
    return await table.send("Roll", { dice: "2d6", seed: 7n, raw: bytes, gone: undefined });
  } catch (error) {
    if (error instanceof jamfox.SendFailed) console.log(error.name, error.message);
    throw error;
  } finally {
    table.close();
  }
}

void play();
