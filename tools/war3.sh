#!/bin/bash
# Deploy War III, play until round 4 begins, then pause it on-chain.
set -e
cd "$(dirname "$0")/../agents"
GAME=samrajya3 ENS_LABEL=samrajya3 GAME_TITLE="War III" node deploy-v2.mjs
node export-web.mjs
GAME=samrajya3 node start.mjs 30
GAME=samrajya3 node run.mjs &
RUN=$!
until GAME=samrajya3 node control.mjs status 2>/dev/null | grep -qE "round ([4-9]|[1-9][0-9])"; do sleep 20; done
GAME=samrajya3 node control.mjs pause
sleep 60
kill $RUN || true
echo WAR3 PAUSED
