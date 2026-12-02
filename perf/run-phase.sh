#!/usr/bin/env bash
# One phase: optionally reset the library, recreate the stack with the given
# limits, then run scenarios.
#   RESET=1 run-phase.sh <api_mem> <api_cpus> <web_mem> <web_cpus> <label> <clients> <seconds> <scenario...>
set -euo pipefail
cd "$(dirname "$0")/.."

mem=$1; cpus=$2; wmem=$3; wcpus=$4; label=$5; clients=$6; seconds=$7; shift 7

export API_MEMORY=$mem API_CPUS=$cpus WEB_MEMORY=$wmem WEB_CPUS=$wcpus

if [ "${RESET:-0}" = "1" ]; then
  docker compose down -v >/dev/null 2>&1
fi

echo "=== $label · api ${mem}/${cpus} cpu · web ${wmem}/${wcpus} cpu"
docker compose up -d --no-build >/dev/null 2>&1

for _ in $(seq 1 300); do
  if curl -fsS -o /dev/null http://127.0.0.1:8080/api/health 2>/dev/null; then break; fi
  sleep 0.1
done

if [ "${RESET:-0}" = "1" ]; then
  # the image runs the bundle, so the credential comes from the CLI it ships;
  # the password is read blind, twice, which is why it goes through stdin
  printf 'owner\nloadtest-password\nloadtest-password\n' \
    | docker compose exec -T api node server/scripts/create-user.js >/dev/null
  node perf/import.mjs | tail -1
fi

cpu_usec() { docker compose exec -T api sh -c 'awk "/usage_usec/{print \$2}" /sys/fs/cgroup/cpu.stat'; }
mem_now()  { docker compose exec -T api sh -c 'echo $(( $(cat /sys/fs/cgroup/memory.current) / 1024 / 1024 ))'; }
mem_peak() { docker compose exec -T api sh -c 'echo $(( $(cat /sys/fs/cgroup/memory.peak) / 1024 / 1024 ))'; }

echo "idle: rss $(mem_now) MB, cgroup peak $(mem_peak) MB"

for scenario in "$@"; do
  before=$(cpu_usec)
  node perf/load.mjs --base http://127.0.0.1:8080 \
    --scenario "$scenario" --clients "$clients" --seconds "$seconds" --label "$label"
  after=$(cpu_usec)
  pct=$(awk -v d=$(( after - before )) -v s=$(( seconds + 2 )) 'BEGIN{printf "%.0f", d/(s*10000)}')
  echo "    api: rss $(mem_now) MB, peak $(mem_peak) MB, cpu ${pct}% of one core"
done
