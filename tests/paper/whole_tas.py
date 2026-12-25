"""Stands in for the program that cuts a .tas into parts. It knows Read, Repeat and lines of keys, and nothing of
the game. What the paper simulator is to do is said by comments in the file: "#paper die r-02 7"."""

import json
import os
import re
import sys


def opened(path):
    with open(path, encoding='utf-8') as f:
        lines = f.read().split('\n')
    out, i = [], 0
    while i < len(lines):
        s = lines[i].strip()
        i += 1
        if s.lower().startswith('read,'):
            name, start, end = [p.strip() for p in s.split(',')][1:4]
            other = opened(os.path.join(os.path.dirname(path), name + '.tas'))
            out += other[other.index('#' + start) : other.index('#' + end)]
        elif s.lower().startswith('repeat'):
            end = next(j for j in range(i, len(lines)) if lines[j].strip().lower() == 'endrepeat')
            out += [x.strip() for x in lines[i:end]] * int(re.split(r'[ ,]+', s)[1])
            i = end + 1
        else:
            out.append(s)
    return out


tas, to, option, finder = sys.argv[1:]
assert option == '--finder' and os.path.isdir(finder)
assert 'DATABASE_URL' not in os.environ
lines = opened(tas)
orders = [s.split()[1:] for s in lines if s.startswith('#paper ')]
if ['uncut'] in orders:
    raise ValueError(f'{tas}: cannot cut this')
rooms, n = [], 0
for s in lines:
    if s.lower().startswith('#lvl_'):
        rooms.append([s[5:], n])
    elif re.match(r'\d+(,|$)', s):
        n += int(s.split(',')[0])
if not rooms:
    raise ValueError(f'{tas}: no room')
chapter = os.path.basename(tas)[:-4]
after = [o[1] for o in orders if o[0] == 'after']
parts = [{'name': chapter, 'start': chapter + '.json', 'inputs': [json.dumps([n, rooms, orders]), *after]}]
if ['again'] in orders:
    parts.append({'name': 'again', 'start': 'checkpoint.json', 'inputs': [json.dumps([1, [['z', 0]], []])]})
with open(to, 'w', encoding='utf-8') as f:
    json.dump({'fresh': False, 'parts': parts}, f)
