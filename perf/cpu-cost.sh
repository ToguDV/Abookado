#!/usr/bin/env bash
# CPU cost per request for each scenario, read from the container's own cgroup.
set -euo pipefail
cd "$(dirname "$0")/.."
label=$1; clients=$2; seconds=$3; shift 3

cpu_usec() { docker compose exec -T api sh -c 'awk "/^usage_usec/{print \$2}" /sys/fs/cgroup/cpu.stat'; }
reqs() { tail -1 ".tmp/perf/results/${label}.jsonl" | sed -E 's/.*"requests":([0-9]+).*/\1/'; }

for scenario in "$@"; do
  before=$(cpu_usec)
  node .tmp/perf/load.mjs --scenario "$scenario" --clients "$clients" --seconds "$seconds" --label "$label" >/dev/null
  after=$(cpu_usec)
  n=$(reqs)
  awk -v d=$(( after - before )) -v r="$n" -v s="$scenario" \
    'BEGIN{ printf "  %-16s %6d reqs · %8.3f ms CPU/req · %6.1f req/s per core\n", s, r, (d/r)/1000, r/(d/1e6) }'
done
