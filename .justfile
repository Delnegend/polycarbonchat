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
        sed -i -E '0,/^  "version": ".*"/s//  "version": "{{ver}}"/' package.json
        ;;
      *) echo "usage: just version get|set X.Y.Z" >&2; exit 1 ;;
    esac

# Build the extension and package it as cairn.vsix.
package:
    #!/usr/bin/env bash
    set -euo pipefail
    # vsce only recognises a license file named LICENSE, but stencil generates LICENSE-MIT.
    # Borrow a copy for the build, and always remove it again, even if packaging fails.
    [ ! -e LICENSE ] || { echo "LICENSE already exists; refusing to overwrite or delete it" >&2; exit 1; }
    trap 'rm -f LICENSE' EXIT
    bun run build
    cp LICENSE-MIT LICENSE
    bunx vsce package --no-dependencies --out cairn.vsix
