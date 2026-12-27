#!/usr/bin/env bash

set -euo pipefail

EXTRA_MONITORS="${AURORA_TEST_EXTRA_MONITORS:-0}"
EXTRA_MONITOR_MODE="${AURORA_TEST_EXTRA_MONITOR_MODE:-1280x720}"
if [[ ! "$EXTRA_MONITORS" =~ ^[0-9]+$ ]]; then
  echo "Invalid AURORA_TEST_EXTRA_MONITORS value: $EXTRA_MONITORS" >&2
  exit 2
fi

SHELL="$1"
shift
EXTRA_ARGS=()

if [[ "${AURORA_TEST_MUTTER_DEVKIT:-0}" == 1 ]]; then
  EXTRA_ARGS+=(--devkit)
fi

for ((index = 0; index < EXTRA_MONITORS; index++)); do
  EXTRA_ARGS+=(--virtual-monitor "$EXTRA_MONITOR_MODE")
done

exec "$SHELL" "$@" "${EXTRA_ARGS[@]}"
