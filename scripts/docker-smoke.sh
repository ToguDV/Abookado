#!/usr/bin/env bash
# What the deployment promises, checked against the running container: the shell,
# the sheet, the asset MIME types the browser refuses to guess, a missing file
# that must not answer with the shell, the session door, an import, a byte range,
# and the service worker's address.
#
#   scripts/docker-smoke.sh                       # http://127.0.0.1:8787
#   BASE_URL=http://box:8787 scripts/docker-smoke.sh
#   BASE_URL=https://library.example.com COOKIE_SECURE=true scripts/docker-smoke.sh
#   USERNAME=owner PASSWORD=... scripts/docker-smoke.sh
#
# It talks HTTP only: nothing here needs the repository, a Node install or a
# package. CI runs it after `docker compose up`, which is why a wrong `.mjs`
# content type — the one that silently breaks every book — cannot ship. One
# process serves both surfaces now, so this also checks the answers a proxy would
# otherwise hide: the 404 that is not the shell, and the encoding of a range.
#
# It stops at the container. The hop in front of it (the owner's proxy, its TLS,
# its body-size limit) is that proxy's own promise, not this script's.
set -euo pipefail

base=${BASE_URL:-http://127.0.0.1:${LIBRARY_PORT:-8787}}

# The documented deployment sets COOKIE_SECURE=true behind HTTPS, and curl does
# not replay a `Secure` cookie over plain HTTP: the session checks below would
# answer 401 and report a broken deployment that is only a broken invocation.
if [[ ${COOKIE_SECURE:-false} == "true" && $base != https://* ]]; then
  echo "✖ COOKIE_SECURE=true needs https:// in BASE_URL, got $base"
  exit 1
fi
username=${USERNAME:-owner}
password=${PASSWORD:-docker-smoke-password}
cookie=$(mktemp)
work=$(mktemp -d)

failures=0
check() {
  local label=$1 expected=$2 actual=$3
  if [[ $actual == "$expected" ]]; then
    printf '  ✓ %-46s %s\n' "$label" "$actual"
  else
    printf '  ✗ %-46s got "%s", expected "%s"\n' "$label" "$actual" "$expected"
    failures=$((failures + 1))
  fi
}

status() { curl -s -o /dev/null -w '%{http_code}' "$@" || true; }
# The value of the first named response header, or an empty string. It reads the
# whole header block on purpose: an `awk ... exit` closes the pipe early, `tr`
# then dies on SIGPIPE, and under `pipefail` that is a failed check on a header
# that was right (this bit CI once, and only on the slower runner).
header() {
  local name=$1
  shift
  curl -sS -o /dev/null -D - "$@" 2>/dev/null | tr -d '\r' \
    | awk -F': ' -v name="$name" 'tolower($0) ~ "^" name ":" && value == "" { value = $2 } END { print value }'
}
# @fastify/send appends `; charset=utf-8` to the JavaScript types, which is valid
# and which the browser accepts as a module; nginx did not, so the check compares
# the media type and not the whole header.
mediatype() { header content-type "$@" | sed -E 's/;[[:space:]]*charset=[^;]*//'; }

cleanup() { rm -f "$cookie"; rm -rf "$work"; }
trap cleanup EXIT

echo "deployment smoke: $base"

# --- the two surfaces ------------------------------------------------------
check "GET /api/health" 200 "$(status "$base/api/health")"
check "GET /" 200 "$(status "$base/")"
check "GET /components/" 200 "$(status "$base/components/")"
check "GET /components redirects" 301 "$(status "$base/components")"
check "the API is not cached" no-store "$(header cache-control "$base/api/health")"
check "the shell is revalidated" no-cache "$(header cache-control "$base/")"
# no pipe and no `grep -q`: the body is captured first, so nothing can die on a
# SIGPIPE halfway through a 2 KB read
shell=$(curl -sS "$base/")
[[ $shell == *'id="root"'* ]] \
  && printf '  ✓ %-46s %s\n' "the app shell is the app" "root" \
  || { printf '  ✗ %-46s\n' "the app shell is not the app"; failures=$((failures + 1)); }

# One process serves both, so a missing file must be a 404 and never the shell:
# an asset path that answers 200 with HTML is a script the browser cannot parse,
# and the reader fails on a file the network calls healthy.
check "GET /no-such-page is a 404" 404 "$(status "$base/no-such-page")"
check "GET /assets/no-such.js is a 404" 404 "$(status "$base/assets/no-such.js")"
missing=$(curl -sS "$base/assets/no-such.js")
[[ $missing == *'"error":"not_found"'* ]] \
  && printf '  ✓ %-46s %s\n' "a missing asset is not the shell" "json" \
  || { printf '  ✗ %-46s\n' "a missing asset is not the shell"; failures=$((failures + 1)); }

# every asset the shell names must resolve: a 200 of HTML for a .js path is a
# parse error in the browser and a green check in curl, so a missing asset is
# checked by looking at the asset itself
assets=$(curl -sS "$base/" | grep -oE '(src|href)="/[^"]+"' | sed -E 's/.*="//; s/"//' | sort -u)
for path in $assets; do
  check "asset $path" 200 "$(status "$base$path")"
done

# --- the MIME types a browser refuses to guess -----------------------------
check "view.js content-type" application/javascript "$(mediatype "$base/vendor/foliate-js/view.js")"
check "pdf.mjs content-type" application/javascript "$(mediatype "$base/vendor/foliate-js/vendor/pdfjs/pdf.mjs")"
check "sw.js content-type" application/javascript "$(mediatype "$base/sw.js")"
check "sw.js revalidates" no-cache "$(header cache-control "$base/sw.js")"
check "manifest content-type" application/manifest+json "$(mediatype "$base/manifest.webmanifest")"
asset=$(echo "$assets" | grep '/assets/' | head -1)
check "hashed asset is immutable" "public, max-age=31536000, immutable" "$(header cache-control "$base$asset")"
# a static file that answered a `Range` could answer a `206` whose body the server
# re-encoded, with a `Content-Range` counted in uncoded octets; nothing here
# resumes a download, so the range is ignored and the whole file comes back
check "a static asset ignores Range" 200 "$(status -H 'range: bytes=0-9' "$base$asset")"
check "the shell is gzipped" gzip "$(header content-encoding -H 'accept-encoding: gzip' "$base/")"
check "the engine is gzipped" gzip "$(header content-encoding -H 'accept-encoding: gzip' "$base/vendor/foliate-js/view.js")"

# --- the door --------------------------------------------------------------
check "GET /api/books without a session" 401 "$(status "$base/api/books")"
check "POST /api/auth/login" 200 "$(status -c "$cookie" -X POST -H 'content-type: application/json' \
  -d "{\"username\":\"$username\",\"password\":\"$password\"}" "$base/api/auth/login")"
check "GET /api/books with a session" 200 "$(status -b "$cookie" "$base/api/books")"
check "GET /api/auth/me" 200 "$(status -b "$cookie" "$base/api/auth/me")"

# --- an import, end to end -------------------------------------------------
# A real EPUB, built here with `zip` so this file stays dependency-free: the
# mimetype entry is stored first and uncompressed, which is what makes it one.
if ! command -v zip >/dev/null; then
  echo "✖ zip is required: the import, range and delete checks are the point"
  exit 1
fi

title="Deployment Smoke $(date +%s)"
mkdir -p "$work/META-INF" "$work/OEBPS"
printf 'application/epub+zip' > "$work/mimetype"
cat > "$work/META-INF/container.xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
XML
cat > "$work/OEBPS/content.opf" <<XML
<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>$title</dc:title><dc:creator>Deployment</dc:creator><dc:subject>Testing</dc:subject>
</metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml"/></manifest>
<spine/>
</package>
XML
(cd "$work" && zip -q -0 -X book.epub mimetype && zip -q -9 -X book.epub META-INF/container.xml OEBPS/content.opf)

uploaded=$(curl -s -b "$cookie" -F "file=@$work/book.epub" -o "$work/upload.json" -w '%{http_code}' "$base/api/books")
check "POST /api/books" 201 "$uploaded"

book_id=$(sed -E 's/.*"id":([0-9]+).*/\1/' "$work/upload.json")
needle=$(printf '%s' "$title" | sed 's/ /%20/g')
found=$(curl -s -b "$cookie" "$base/api/books?q=$needle" | grep -c "\"id\":$book_id" || true)
check "the import is searchable" 1 "$found"

content_type=$(header content-type -b "$cookie" -H 'range: bytes=0-99' "$base/api/books/$book_id/file")
range_status=$(status -b "$cookie" -H 'range: bytes=0-99' "$base/api/books/$book_id/file")
check "GET file with a range" 206 "$range_status"
# the book route is the one place a range is real: with gzip offered, the body
# must stay the ten bytes `Content-Range` names, so there is no `content-encoding`
check "a book range carries no encoding" "" "$(header content-encoding -b "$cookie" -H 'accept-encoding: gzip' -H 'range: bytes=0-99' "$base/api/books/$book_id/file")"
check "the range is the book's type" application/epub+zip "$content_type"

check "DELETE the imported book" 204 "$(status -b "$cookie" -X DELETE "$base/api/books/$book_id")"

if [[ $failures -gt 0 ]]; then
  echo "✖ $failures check(s) failed"
  exit 1
fi
echo "✔ the deployment answers"
