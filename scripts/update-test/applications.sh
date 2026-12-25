#!/bin/sh
# Run this yourself, at the Mac: it shows whether macOS lets an app in Applications replace itself.
# It uses an app of its own, "Wadi Update Test". Your Wadi, its data and your keychain are not used.
set -eu
cd "$(dirname "$0")/../.."
app="/Applications/Wadi Update Test.app"
[ "$(uname -sm)" = "Darwin arm64" ] || { echo "This needs an Apple Silicon Mac."; exit 1; }
[ ! -e "$app" ] && [ ! -L "$app" ] || { echo "$app is already there. Move it to the Trash first."; exit 1; }
cat <<'TEXT'
This takes a few minutes. A test app, "Wadi Update Test", opens and closes by itself several times.
Your own Wadi is not touched. The test app is removed at the end, also if you stop early.

Watch for any message from macOS about "Wadi Update Test", for example that it
"was prevented from modifying apps", or one that asks for a password.
If you see one: write down its words, then choose Don't Allow or Cancel.

Press Return to start. Press Control-C to stop.
TEXT
read -r _
# The app was not there before, so whatever is there now belongs to this test.
clean() { pkill -KILL -f "^$app/Contents/" 2>/dev/null || :; rm -rf "$app"; }
trap clean EXIT
# Control-C also reaches the test, which then removes everything. Wait for that.
trap : INT TERM HUP
result=0
pnpm install --frozen-lockfile >/dev/null && node scripts/update-test/run.mjs mac --applications || result=1
clean
echo
if [ -e "$app" ]; then echo "Please move $app to the Trash."; result=1; fi
if [ "$result" = 0 ]; then
  echo "IT WORKS. Did macOS show a message? If not, you are done. If it did, send its words."
else
  echo "IT DID NOT WORK, or was stopped. Send the lines above, and the words of any message from macOS."
fi
exit "$result"
