#!/usr/bin/env bash
# CloudTAK's own lint, run over the Dispatcher's web plugin folder (ops #1671).
#
# CloudTAK's image build runs `npm run lint` in app/, and that command lints app/plugins/ too. Whatever sits
# in the plugin folder is linted: install.sh copies plugin/ there, and the TAK Portal Marketplace copies the
# whole plugin/ folder (its catalog entry says web.source "plugin"), unit tests included. Dispatcher 1.8.3
# put `any` in plugin/test and the CloudTAK build stopped at lint on 14.5.2, 14.6.1 and main.
# This copies plugin/ into a CloudTAK checkout the way the Marketplace does and runs CloudTAK's own eslint
# config over it. Needs `npm ci` done in <CloudTAK>/app first.
#
# Run it:  bash .github/ci/cloudtak_lint.sh /path/to/CloudTAK
set -euo pipefail

ct="${1:?usage: cloudtak_lint.sh CLOUDTAK_CHECKOUT}"
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
app="$ct/app"
[ -f "$app/eslint.config.js" ] || { echo "no $app/eslint.config.js: not a CloudTAK checkout" >&2; exit 2; }
[ -d "$app/node_modules/eslint" ] || { echo "run npm ci in $app first" >&2; exit 2; }
[ -d "$repo/plugin" ] || { echo "no plugin/ folder in $repo" >&2; exit 2; }

dest="$app/plugins/tak-dispatcher"
rm -rf "$dest"
cp -R "$repo/plugin" "$dest"
# The plugin's own node_modules (if a developer ran npm install there) is not what CloudTAK builds.
rm -rf "$dest/node_modules"

echo "CloudTAK $(node -p "require('$app/package.json').version"): linting app/plugins/tak-dispatcher with CloudTAK's own config"
cd "$app"
npx --no-install eslint --config eslint.config.js ./plugins/tak-dispatcher/
echo "lint clean"
