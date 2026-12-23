#!/bin/sh
# Everything the client's CI checks, as a contributor runs it: formatting, the declarations' type
# check, the tests in headless Chromium, the reference's samples, the documentation's links, the
# reference built as a release builds it, and the crate that hands the servers the script. It needs
# Node 24, npm and cargo on PATH, and Playwright's Chromium, which `npx playwright install chromium`
# fetches.
set -eu
cd "$(dirname "$0")"

npm ci --no-audit --no-fund
./node_modules/.bin/prettier --check .
./node_modules/.bin/tsc --noEmit --strict --target es2022 --lib es2022,dom test/types.ts
# A page in JavaScript checked with checkJs alone, as an editor checks one: under strict, the
# page's own unannotated parameters would be errors, whatever the declarations say.
./node_modules/.bin/tsc --noEmit --strict false --allowJs --checkJs --target es2022 \
  --lib es2022,dom test/types.js
node --test --test-timeout=600000 "test/**/*.test.mjs"
node docs/samples.mjs
./check-links.sh

# The reference, at the base a release of this version is built at. The docs kit fails the build on
# a page that breaks its rules. Its dependencies are the docs project's own, kept out of the
# client's package.
version=$(node -p 'require("./package.json").version')
(cd docs && npm ci --no-audit --no-fund && ./node_modules/.bin/astro build --base "/client/v$version")

cargo fmt --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked
