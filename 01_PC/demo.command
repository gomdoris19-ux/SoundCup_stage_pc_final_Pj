#!/bin/bash
cd "$(dirname "$0")" || exit 1
node tools/stage.mjs --demo --open
