#!/usr/bin/env bash
# Start the Domino backend on a host such as Railway.
#   /data           persistent volume; /app/.domino points at it, so every ".domino/..." path is on it
#   DOMINO_SECRET_FILES  base64 .tar.gz of the key files (wallets, accounts); unpacked once, never overwritten
#   PORT            public port for the API (set by the host); the MCP server listens on MCP_PORT (8790)
set -u
DATA=${DATA_DIR:-/data}
mkdir -p "$DATA"
if [ ! -e /app/.domino ]; then ln -s "$DATA" /app/.domino; fi
if [ -n "${DOMINO_SECRET_FILES:-}" ]; then
  echo "$DOMINO_SECRET_FILES" | base64 -d | tar -xzf - -C "$DATA" --skip-old-files || echo "could not unpack DOMINO_SECRET_FILES"
fi
CLI="node packages/services/dist/cli.js"
API_PORT=${PORT:-8787}
export MCP_PROXY_PORT=${MCP_PORT:-8790}
if [ ! -f "$DATA/chains.json" ]; then
  # Fresh volume: serve only the API until the state is uploaded (POST /api/admin/seed), then restart.
  echo "no state on $DATA yet: API only, waiting for POST /api/admin/seed"
  exec $CLI api "$API_PORT"
fi
$CLI api "$API_PORT" &
$CLI mcp:http "${MCP_PORT:-8790}" 127.0.0.1 &
$CLI daemon "${DAEMON_INTERVAL:-30}" &
# if any of the three stops, stop the container so the host restarts all of them
wait -n
echo "a Domino process exited; restarting the container"
exit 1
