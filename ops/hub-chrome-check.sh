#!/usr/bin/env bash
# ============================================================================
# ops/hub-chrome-check.sh — does the Chrome puppeteer uses start on this machine?
#
# Run by scripts/deploy-server.sh after it put Chrome's two missing libraries into ~/lib
# (ops/hub-lib/README.md). Checks the Chrome puppeteer will launch (Scout's captures): it exists, every
# library it links resolves with LD_LIBRARY_PATH=~/lib, and it starts (`--version`: one process, no
# browser). Prints one line; exits 1 with CHROME … in capitals when something is wrong.
# ============================================================================
NODE="${OSKAR_NODE_BIN:-/opt/alt/alt-nodejs24/root/usr/bin/node}"
[ -x "$NODE" ] || NODE="$(command -v node)"
cd "$HOME/webbuilder" || { echo "CHROME CHECK: no ~/webbuilder"; exit 1; }
C="$("$NODE" -e 'Promise.resolve(require("puppeteer").executablePath()).then((p) => console.log(p))' 2>/dev/null)"
if [ -z "$C" ] || [ ! -x "$C" ]; then
  echo "CHROME MISSING: puppeteer expects '${C:-?}'. Install it: cd ~/webbuilder && npx puppeteer browsers install chrome"
  exit 1
fi
missing="$(LD_LIBRARY_PATH="$HOME/lib" ldd "$C" 2>&1 | grep 'not found')"
if [ -n "$missing" ]; then
  echo "CHROME LIBRARIES MISSING for $C:"
  echo "$missing"
  exit 1
fi
version="$(LD_LIBRARY_PATH="$HOME/lib" timeout 30 "$C" --version 2>&1)" || { echo "CHROME DOES NOT START: $C — $version"; exit 1; }
echo "chrome ok: $version ($C)"
