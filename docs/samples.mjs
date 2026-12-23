// Checks every JavaScript and TypeScript sample in the reference's pages against the client, so that
// a page cannot show code the client would not take. Each fenced block whose language is `js` or
// `ts` is checked on its own:
//
// - a `js` block must compile as a classic script, which is how a game's page loads its scripts
//   with a plain script tag (so no `import`, and no `await` outside a function), and must
//   type-check against client.d.ts with TypeScript's checkJs, which catches a misspelt option, a
//   handler given the wrong shape and a value `send` does not take. It is checked without
//   `strict`, so that everyday browser code such as `document.getElementById(..).textContent`
//   passes as it does in a game's script;
// - a `ts` block must type-check against client.d.ts with `strict`.
//
// client.d.ts is taken in as a game's project takes it in, by `"types": ["jamfox"]` with this
// repository installed as the package `jamfox`.
//
// samples.d.ts declares the few functions the samples call but leave to the page, such as `say`.
// Errors are reported at the page's own line. Run from the repository's root after `npm ci`, which
// installs TypeScript: `node docs/samples.mjs`. Exits 1 naming every sample that fails.

import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { Script } from "node:vm";

const root = resolve(import.meta.dirname, "..");
const pages = join(import.meta.dirname, "src/content/docs");

// Every fenced block of `lang` in `source`, with the line its code starts on, counted from 1. A
// block inside a list item is indented; its indentation is taken off.
function blocks(source) {
  const found = [];
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const open = /^( *)(`{3,})([A-Za-z]*)\s*$/.exec(lines[i]);
    if (!open) continue;
    const [, indent, fence, lang] = open;
    const code = [];
    let j = i + 1;
    for (; j < lines.length && !lines[j].startsWith(`${indent}${fence}`); j++) {
      code.push(lines[j].slice(indent.length));
    }
    if (lang === "js" || lang === "ts") found.push({ lang, line: i + 2, code: code.join("\n") });
    i = j;
  }
  return found;
}

function markdownFiles(directory) {
  return readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

// The samples' directory, where this repository is installed as the `jamfox` package, as a game's
// project installs it.
const out = mkdtempSync(join(tmpdir(), "jamfox-samples-"));
mkdirSync(join(out, "node_modules"));
symlinkSync(root, join(out, "node_modules/jamfox"), "dir");
const failures = [];
// Each sample's file, by the name TypeScript reports it under, and the page and line it came from.
const origins = new Map();
const samples = { js: [], ts: [] };

for (const page of markdownFiles(pages)) {
  const shown = relative(root, page);
  for (const { lang, line, code } of blocks(readFileSync(page, "utf8"))) {
    if (lang === "js") {
      try {
        new Script(code, { filename: shown, lineOffset: line - 1 });
      } catch (error) {
        // A SyntaxError's stack starts with the file and line it is at.
        const at = new RegExp(`^${RegExp.escape(shown)}:(\\d+)`).exec(error.stack ?? "");
        failures.push(`${shown}:${at ? at[1] : line}: not a classic script: ${error.message}`);
      }
    }
    // Blank lines first, so that TypeScript's line numbers are the page's; then an export, so that
    // each sample is a module, whose names are its own.
    const name = `${shown.replaceAll("/", "_")}-${line}.${lang}`;
    writeFileSync(join(out, name), `${"\n".repeat(line - 1)}${code}\nexport {};\n`);
    origins.set(name, shown);
    samples[lang].push(name);
  }
}

const tsc = join(root, "node_modules/.bin/tsc");
for (const [lang, files] of Object.entries(samples)) {
  if (files.length === 0) continue;
  const config = join(out, `tsconfig.${lang}.json`);
  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: {
        target: "es2022",
        lib: ["es2022", "dom"],
        module: "preserve",
        noEmit: true,
        // As a game's project takes the declarations in: by the package's name.
        types: ["jamfox"],
        ...(lang === "ts" ? { strict: true } : { strict: false, allowJs: true, checkJs: true }),
      },
      files: [join(import.meta.dirname, "samples.d.ts"), ...files],
    }),
  );
  try {
    execFileSync(tsc, ["-p", config, "--pretty", "false"], { cwd: out, encoding: "utf8" });
  } catch (error) {
    const said = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim() || error.message;
    for (const report of said.split("\n")) {
      const at = /^(?:.*[/\\])?([^/\\(]+)\((\d+),(\d+)\): (.*)$/.exec(report);
      const origin = at && origins.get(at[1]);
      failures.push(origin ? `${origin}:${at[2]}:${at[3]}: ${at[4]}` : report);
    }
  }
}

rmSync(out, { recursive: true, force: true });
const count = samples.js.length + samples.ts.length;
if (failures.length > 0) {
  console.error(failures.join("\n"));
  console.error(`samples: ${failures.length} problems in the reference's ${count} samples`);
  process.exit(1);
}
console.log(`samples: all ${count} of the reference's samples check`);
