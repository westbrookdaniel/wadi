#!/bin/sh
# Run this yourself, at the Mac: it shows whether macOS lets an app in Applications replace itself.
# It uses an app of its own, "Wadi Update Test". Your Wadi, its data and your keychain are not used.
set -eu
cd "$(dirname "$0")/../.."
app="/Applications/Wadi Update Test.app"
[ "$(uname -sm)" = "Darwin arm64" ] || { echo "This needs an Apple Silicon Mac."; exit 1; }
[ ! -e "$app" ] || { echo "$app is already there. Move it to the Trash first."; exit 1; }
cat <<'TEXT'
This takes about five minutes. An app called "Wadi Update Test" is put in Applications.
It opens and closes several times and updates itself a few times. At the end it is removed.

Watch for a message from macOS, such as:
  - "Wadi Update Test" was prevented from modifying apps on your Mac
  - "Wadi Update Test" would like to manage or access other apps
  - a request for your password or keychain
If one appears, note its exact words and choose Don't Allow. None is expected.

Press Return to start, or Control-C to stop.
TEXT
read -r _
pnpm install --frozen-lockfile >/dev/null
if node scripts/update-test/run.mjs mac --applications; then
  echo; echo "It works: the app in Applications replaced itself. If macOS showed no message, nothing more is needed."
else
  echo; echo "It did not work. Send the lines above, and the words of any message from macOS."
fi
[ -e "$app" ] && echo "Please move $app to the Trash." || echo "Everything was removed again."
