"""Summarize one complete Pi benchmark run as Markdown."""

import argparse
from collections import defaultdict
import json
from math import ceil
from pathlib import Path
from statistics import median


def p95(samples):
    return sorted(samples)[ceil(len(samples) * .95) - 1]


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('jsonl', type=Path)
parser.add_argument('--smoke', action='store_true')
args = parser.parse_args()
rounds, key_count, resize_count = (1, 4, 2) if args.smoke else (6, 25, 12)
groups = defaultdict(list)
for line in args.jsonl.read_text().splitlines():
    row = json.loads(line)
    if len(row['keys']) != key_count or len(row['resize']) != resize_count:
        parser.error('Unexpected sample counts; check --smoke')
    groups[row['runtime'], row['tools'], row['mode']].append(row)

modes = ['raw', 'features', 'full']
if any(mode in ('prompt', 'transcript') for _, _, mode in groups):
    modes.extend(['prompt', 'transcript'])
cells = [(rt, tools, mode) for rt in ('node', 'binary') for tools in (0, 120) for mode in modes]
if groups.keys() != set(cells) or any(len(rows) != rounds for rows in groups.values()):
    parser.error(f'Expected {rounds} complete round(s) of {len(cells)} launches')

if args.smoke:
    print('Smoke only; not comparable to baseline.\n')
print('| Runtime | Tools | Mode | Open median (min–max) ms | Key p50/p95 ms | Resize p50/p95 ms | First key median ms |')
print('|---|---:|---|---:|---:|---:|---:|')
for rt, tools, mode in cells:
    rows = groups[rt, tools, mode]
    opens = [r['open'] for r in rows]
    keys = [k for r in rows for k in r['keys']]
    sizes = [s for r in rows for s in r['resize']]
    first = median(r['keys'][0] for r in rows)
    print(f'| {rt} | {tools} | {mode} | {median(opens):.2f} ({min(opens):.2f}–{max(opens):.2f}) '
          f'| {median(keys):.2f}/{p95(keys):.2f} | {median(sizes):.2f}/{p95(sizes):.2f} | {first:.2f} |')
