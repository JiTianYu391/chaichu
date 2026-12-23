#!/bin/sh
# 并行探测 6 栋楼的静置、次要构件与关键柱表现
cd "$(dirname "$0")/.." || exit 1
D=$(mktemp -d)
for l in brickHouse garage office waterTower chimney tower; do npx tsx scripts/probe.ts "$l" "$1" > "$D/$l" 2>&1 & done
wait
for l in brickHouse garage office waterTower chimney tower; do cat "$D/$l"; done
rm -r "$D"
