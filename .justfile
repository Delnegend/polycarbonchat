@default:
    just --list

# The chat in a browser with a scripted fake agent (Vite's dev server; extra arguments go to it).
dev *args:
    bunx vp dev {{args}}

# The CI gate. Only verifies, never rewrites files.
check:
    bunx vp check
    bunx --no-install knip
    bunx vp test run

# The unit tests, watching for changes (extra arguments go to the runner).
test *args:
    bunx vp test {{args}}

version action ver="":
    #!/usr/bin/env bash
    set -euo pipefail
    case "{{action}}" in
      get)
        python3 -I -c "import json; print(json.load(open('package.json'))['version'])"
        ;;
      set)
        [[ "{{ver}}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "usage: just version set X.Y.Z" >&2; exit 1; }
        sed -i -E '0,/^  "version": ".*"/s//  "version": "{{ver}}"/' package.json companion/package.json
        ;;
      *) echo "usage: just version get|set X.Y.Z" >&2; exit 1 ;;
    esac

# Build the webview and both extensions, then package them as polycarbonchat.vsix and polycarbonchat-companion.vsix.
build:
    #!/usr/bin/env bash
    set -euo pipefail
    # vsce only recognises a license file named LICENSE, but stencil generates LICENSE-MIT.
    # Borrow a copy for the build, and always remove it again, even if packaging fails.
    [ ! -e LICENSE ] || { echo "LICENSE already exists; refusing to overwrite or delete it" >&2; exit 1; }
    trap 'rm -f LICENSE' EXIT
    bunx vp build
    bunx vp pack
    # Each package ships a single bundle, so it must not need another file (the build once split shared code out).
    for bundle in extension companion; do
      ! grep -q 'require("\./' "dist/$bundle.cjs" || { echo "dist/$bundle.cjs needs another file and would not start" >&2; exit 1; }
    done
    # Install only the adapters' JavaScript dependencies. Their optional platform packages contain the agents.
    mkdir -p dist/adapters
    cp adapters/{package.json,bun.lock,bunfig.toml} dist/adapters/
    (cd dist/adapters && bun install --frozen-lockfile --omit=optional --ignore-scripts)
    cp LICENSE-MIT LICENSE
    bunx vsce package --no-dependencies --out polycarbonchat.vsix
    # The PolycarbonChat Companion is staged in its own folder: its manifest and bundle, and the sounds.
    stage=dist/companion-package
    rm -rf "$stage"
    mkdir -p "$stage/media"
    cp companion/package.json companion/README.md companion/.vscodeignore "$stage/"
    cp dist/companion.cjs "$stage/extension.cjs"
    cp -r media/sounds "$stage/media/sounds"
    cp media/icon.png "$stage/media/icon.png"
    cp LICENSE "$stage/LICENSE"
    # The browser tools are adapted from MIT licensed work, whose licence asks that its notice travels with them.
    cp THIRD-PARTY-NOTICES.md "$stage/"
    (cd "$stage" && bunx vsce package --no-dependencies --out ../../polycarbonchat-companion.vsix)

install:
    code --install-extension polycarbonchat.vsix
    code --install-extension polycarbonchat-companion.vsix
