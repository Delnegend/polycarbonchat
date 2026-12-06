@default:
    just --list

# The CI gate. Only verifies, never rewrites files.
check:
    bunx vp check
    bunx vp test run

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

# Build the extension and package it as polycarbonchat.vsix.
package:
    #!/usr/bin/env bash
    set -euo pipefail
    # vsce only recognises a license file named LICENSE, but stencil generates LICENSE-MIT.
    # Borrow a copy for the build, and always remove it again, even if packaging fails.
    [ ! -e LICENSE ] || { echo "LICENSE already exists; refusing to overwrite or delete it" >&2; exit 1; }
    trap 'rm -f LICENSE' EXIT
    bun run build
    # The package ships only dist/extension.cjs, so it must not need another file (the build once split shared code out).
    ! grep -q 'require("\./' dist/extension.cjs || { echo "dist/extension.cjs needs another file and would not start" >&2; exit 1; }
    cp LICENSE-MIT LICENSE
    bunx vsce package --no-dependencies --out polycarbonchat.vsix

# Build the PolycarbonChat Sounds companion and package it as polycarbonchat-sounds.vsix.
package-companion:
    #!/usr/bin/env bash
    set -euo pipefail
    bun run build
    ! grep -q 'require("\./' dist/companion.cjs || { echo "dist/companion.cjs needs another file and would not start" >&2; exit 1; }
    stage=dist/companion-package
    rm -rf "$stage"
    mkdir -p "$stage/media"
    cp companion/package.json companion/README.md companion/.vscodeignore "$stage/"
    cp dist/companion.cjs "$stage/extension.cjs"
    cp -r media/sounds "$stage/media/sounds"
    cp media/icon.png "$stage/media/icon.png"
    # As above, vsce wants the license file to be called LICENSE.
    cp LICENSE-MIT "$stage/LICENSE"
    (cd "$stage" && bunx vsce package --no-dependencies --out ../../polycarbonchat-sounds.vsix)
