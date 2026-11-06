#!/bin/sh
# Everything the client's CI checks, as a contributor runs it: formatting, the declarations' type
# check, the tests in headless Chromium, the documentation's links, and the crate that hands the
# servers the script. It needs Node, npm and cargo on PATH, and Playwright's Chromium, which
# `npx playwright install chromium` fetches.
set -eu
cd "$(dirname "$0")"

npm ci --no-audit --no-fund
./node_modules/.bin/prettier --check .
./node_modules/.bin/tsc --noEmit --strict --target es2022 --lib es2022,dom test/types.ts
node --test --test-timeout=600000 "test/**/*.test.mjs"
./check-links.sh

cargo fmt --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked
