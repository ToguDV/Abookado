# Load tests

What the containerised deployment does under a ceiling, measured rather than guessed. The numbers
this harness produced are in [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md#deployment-docker);
this file is how to reproduce them.

Nothing here is part of the app or its build: these scripts drive the HTTP surface from outside and
never import the server. Node only (no k6, no ab beyond the two static checks below), and every
request goes to the container that serves both the built client and the API (ADR-0049), the way a
browser does — through your reverse proxy if it is in front.

## 1. Build, start, seed

```bash
docker compose up -d --build

# the books the tests read: real EPUBs and PDFs built by server/test/fixtures.ts
npx tsx perf/fixtures.ts

# the credential the load tests sign in with: the CLI the image ships reads the
# password blind, twice, so it goes through stdin
printf 'owner\nloadtest-password\nloadtest-password\n' \
  | docker compose exec -T api node server/scripts/create-user.js

node perf/import.mjs                     # 300 books through POST /api/books
node perf/fixtures.ts --many 2700 && node perf/import.mjs --dir .tmp/perf/books   # 3,000 books
```

`perf/fixtures.ts --many` writes into the same directory, so the second import adds to the first.
Reset the library with `docker compose down -v` and repeat from the top.

## 2. Measure

```bash
# one phase: limits, then scenarios. Every run appends a JSON line to perf/results/.
RESET=1 perf/run-phase.sh 128m 0.25 tiny-128m-0.25cpu 16 15 \
  health shelf search mix progress download pdfrange annotationWrite

# CPU per request, read from the container's own cgroup (the number that matters on one core)
perf/cpu-cost.sh cpu-128m 8 15 health shelf search detail cover login

# concurrent imports, deleted again afterwards
node perf/upload.mjs --count 3 --label tiny
node perf/upload.mjs --count 1 --dir .tmp/perf/books --label huge

# the real client: sign in, shelf, live search, EPUB, a PDF opened by byte ranges,
# the service worker's install — the only check that catches a wrong MIME type
node perf/browser.mjs --label tiny

# the built client, from the same process: the shell, one hashed bundle and the
# engine module, each with and without gzip. These two lines drop the container
# limits on purpose: they measure the static path, not the ceiling.
ab -q -k -n 3000 -c 20 http://127.0.0.1:8787/
ab -q -k -n 3000 -c 20 -H 'Accept-Encoding: gzip' http://127.0.0.1:8787/
ab -q -k -n 2000 -c 20 "http://127.0.0.1:8787$(ls dist/assets/index-*.js | head -1 | sed 's|dist||')"
ab -q -k -n 2000 -c 20 -H 'Accept-Encoding: gzip' "http://127.0.0.1:8787$(ls dist/assets/index-*.js | head -1 | sed 's|dist||')"
ab -q -k -n 500 -c 20 -H 'Accept-Encoding: gzip' http://127.0.0.1:8787/vendor/foliate-js/vendor/pdfjs/pdf.mjs
docker stats --no-stream
```

Scenarios live in the `SCENARIOS` map in `load.mjs`; each one is a request shape, so adding a route
is a few lines there rather than a new tool.

## What to watch

- **`errors` and the status map** — a 5xx or a dropped connection is the finding, not the average.
- **`p99`**, not the mean: with one core, the queue is what a person feels.
- **The cgroup peak** printed after each scenario (`memory.current` / `memory.peak`). Under a
  ceiling the peak usually *is* the ceiling: page cache from a large upload counts, and it is
  reclaimed rather than fatal. `OOMKilled` is the verdict that matters
  (`docker inspect library-api-1 --format '{{.State.OOMKilled}}'`).
- **CPU per request** from `cpu-cost.sh`: throughput is a property of the box, CPU per request is a
  property of the code, and it is the only number that transfers between machines.
