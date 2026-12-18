#!/usr/bin/env bash
# Mirror this app into ../decision-keeper-judges: same code, no licensing block,
# its own app id. The judges copy is the shareable install for Devpost; this
# (licensed) app is the Marketplace listing.
set -euo pipefail
cd "$(dirname "$0")/.."
J=../decision-keeper-judges
JID=$(grep -m1 "^  id:" "$J/manifest.yml")
tar --exclude=node_modules --exclude=.git --exclude=.forge --exclude=remote --exclude=.env.forge --exclude=.bridge-url.local --exclude=manifest.yml -cf - . | (cd "$J" && tar -xf -)
node -e "
const fs=require('fs');let s=fs.readFileSync('manifest.yml','utf8');
s=s.replace('  licensing:\n    enabled: true\n','').replace(/^  id: .*\$/m, process.argv[1]);
fs.writeFileSync('$J/manifest.yml',s);" "$JID"
echo "synced -> $J ($JID)"
