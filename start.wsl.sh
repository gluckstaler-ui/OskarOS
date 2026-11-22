#!/bin/bash
# OskarOS — WSL launcher (Windows Subsystem for Linux).
#
# Why this exists (vs start.sh): start.sh runs a sudo :80 port-forwarder,
# which pops a password prompt — bad for a double-click icon. Under WSL2,
# Windows forwards localhost into the distro automatically, so we just run
# the dev server on :3000 and Windows reaches it at http://localhost:3000.
# No sudo, no port-forwarder.
#
# Invoked by windows/OskarOS-launch.bat. Can also be run directly:
#   bash start.wsl.sh
set -e
cd "$(dirname "$0")"

echo "──────────────────────────────────────────"
echo " 🪐  OskarOS  (WSL)"
echo "──────────────────────────────────────────"
echo "  CRM:    http://localhost:3000/crm"
echo "  App:    http://localhost:3000"
echo "  Stop:   Ctrl+C  (or close this window)"
echo "──────────────────────────────────────────"
echo ""

# Free :3000 if a prior run is still holding it.
pkill -f "next dev" 2>/dev/null || true

# `npm run dev` runs predev (builds the MCP server) then `node server.js`.
# All interfaces so both Windows-localhost forwarding and the LAN can reach it.
# server.js ignores -H/-p (it reads BIND_HOST and PORT); its dev default is
# 127.0.0.1 since 2026-11-22, so this machine says 0.0.0.0 explicitly.
BIND_HOST=0.0.0.0 PORT=3000 npm run dev
