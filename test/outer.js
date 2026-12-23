// A stand-in for the outer half of the browser client, which plays the outer half's side of the
// relay, as the platform specifies it, and nothing more: it frames the game's page as the outer
// half does, takes a join only from that frame's window, and from then on says to the document
// that joined last only what the test tells it to, keeping everything it hears. What client.js
// makes of the relay is then all there is to see, with no connection or server behind it.
//
// Bytes cross between the test and this page as `{ bytes: [...] }`, since what Playwright carries
// is JSON's and more, but no Uint8Array: what this page hears it keeps so, and what it is told to
// say it turns back into a Uint8Array whose buffer is transferred, as the outer half's are.

const game = document.createElement("iframe");
game.setAttribute("sandbox", "allow-scripts");
game.title = "Game";
game.src = "game.html";
document.body.append(game);

// The port of the document that joined last.
let port = null;

globalThis.relay = {
  // Each join the frame posted to this window, as it came, with how many ports came with it.
  joins: [],
  // Everything else the frame posted to this window, which the relay has no use for.
  posted: [],
  // Everything heard on the port of each document that joined, in order.
  heard: [],
};

addEventListener("message", (event) => {
  if (event.source !== game.contentWindow) return;
  const [joining] = event.ports;
  if (event.data?.jamfox?.type !== "join" || joining === undefined) {
    relay.posted.push(event.data);
    return;
  }
  relay.joins.push({ said: event.data, ports: event.ports.length });
  // As the outer half does: a document that joins after another replaces it.
  port?.close();
  port = joining;
  joining.onmessage = ({ data }) => relay.heard.push(kept(data));
});

// What was heard, with each Uint8Array of a message's fields as its bytes.
function kept(said) {
  if (said === null || typeof said !== "object") return said;
  return Object.fromEntries(
    Object.entries(said).map(([name, value]) => [
      name,
      value instanceof Uint8Array ? { bytes: Array.from(value) } : value,
    ]),
  );
}

// Says `message` to the document that joined last, each field given as `{ bytes }`, at any depth,
// sent as a Uint8Array of its own, transferred: a command's answer carries a refusal's reason so,
// inside its outcome.
globalThis.say = (message) => {
  const moved = [];
  const said = (value) => {
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value.bytes)) {
      const bytes = new Uint8Array(value.bytes);
      moved.push(bytes.buffer);
      return bytes;
    }
    if (Array.isArray(value)) return value.map(said);
    return Object.fromEntries(Object.entries(value).map(([name, member]) => [name, said(member)]));
  };
  port.postMessage(said(message), moved);
};
