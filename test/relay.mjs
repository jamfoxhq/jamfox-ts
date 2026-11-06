// What the relay tests run on: a static server for this package's files, and a game's page in
// headless Chromium through Playwright, framed by a stand-in for the outer half (outer.js) that the
// test speaks for. client.js is served as it is, so what is tested is the file a game loads.

import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";

import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "..");

// Far longer than anything a test waits for takes, so that a wait that runs out is something that
// was never going to happen.
const WAITING_MS = 30_000;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

// This package's files, on a port the system chooses: the outer page at /test/outer.html, which
// frames /test/game.html, which loads /client.js.
export async function serve() {
  const server = createServer(async (request, response) => {
    const path = resolve(root, `.${new URL(request.url, "http://here").pathname}`);
    const type = TYPES[extname(path)];
    let body;
    if (type !== undefined && path.startsWith(root + sep)) {
      body = await readFile(path).catch(() => undefined);
    }
    if (body === undefined) {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("Not here.");
      return;
    }
    response.writeHead(200, { "content-type": type, "cache-control": "no-store" });
    response.end(body);
  });
  await new Promise((listening, failed) => {
    server.once("error", failed);
    server.listen(0, "127.0.0.1", listening);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close() {
      server.closeAllConnections();
      return new Promise((closed) => server.close(closed));
    },
  };
}

// Every page still open, so that the pages a failing case leaves are closed after it all the same.
const live = new Set();

export function browser() {
  return chromium.launch();
}

export async function closeAll() {
  const closing = [...live].map((context) => context.close());
  live.clear();
  await Promise.all(closing);
}

// What `check` answers once it answers anything, asked until then.
export async function eventually(check, awaited) {
  const deadline = Date.now() + WAITING_MS;
  for (;;) {
    const answer = await check();
    if (answer) return answer;
    if (Date.now() > deadline) throw new Error(`${awaited} never happened`);
    await new Promise((later) => setTimeout(later, 20));
  }
}

// The game's page, framed by the stand-in, or, with `framed` false, opened by itself. With
// `clock`, the page's time is Playwright's, so that a test can move it on past what the client
// waits for rather than wait.
export async function open(browser, origin, { framed = true, clock = false } = {}) {
  const context = await browser.newContext();
  live.add(context);
  const page = await context.newPage();
  if (clock) await page.clock.install();
  await page.goto(`${origin}/test/${framed ? "outer" : "game"}.html`);
  const game = () =>
    framed ? page.frames().find((frame) => frame !== page.mainFrame()) : page.mainFrame();
  await eventually(
    () =>
      game()
        ?.evaluate(() => typeof joinNoting === "function")
        .catch(() => false),
    "the game's page loading",
  );
  const outer = page.mainFrame();

  const seen = () => game().evaluate(() => seen);
  const heard = () => outer.evaluate(() => relay.heard);

  return {
    page,
    clock: page.clock,
    // Evaluates `fn` in the game's page, with `arg`.
    evaluate: (fn, arg) => game().evaluate(fn, arg),
    // What the client told the game's page, as game.js notes it.
    seen,
    // What the stand-in heard on the ports of the documents that joined, in order.
    heard,
    // Each join the stand-in took, and anything else the frame posted to its window.
    joins: () => outer.evaluate(() => relay.joins),
    posted: () => outer.evaluate(() => relay.posted),
    // Says `message` to the document that joined last, as the outer half would.
    say: (message) => outer.evaluate((message) => say(message), message),
    // What the game's page was told, once `holds` is true of it.
    async until(holds, awaited) {
      let shown = [];
      try {
        return await eventually(async () => {
          shown = await seen();
          return holds(shown) && shown;
        }, awaited);
      } catch (error) {
        error.message += `; the page was told ${JSON.stringify(shown)}`;
        throw error;
      }
    },
    // What the stand-in heard, once `holds` is true of it.
    async hears(holds, awaited) {
      let said = [];
      try {
        return await eventually(async () => {
          said = await heard();
          return holds(said) && said;
        }, awaited);
      } catch (error) {
        error.message += `; the stand-in heard ${JSON.stringify(said)}`;
        throw error;
      }
    },
  };
}
