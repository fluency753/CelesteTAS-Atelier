"""Stands in for the program that plays the parts one after the other."""

import os
from types import SimpleNamespace

import sim


def play(parts, starts, fresh=False):
    done = []
    for p in parts:
        with sim.Sim(os.path.join(starts, p['start']), False, {}) as s:
            r = s.run(p['inputs'])
        over = r.stop in ('complete', 'return_to_map')
        report = {'deaths': r.deaths}
        done.append(SimpleNamespace(stop=r.stop, detail=r.detail, room=r.room, ok=over, file_time=r.n + 88, chapter_time=r.n, report=report))
        if not over:
            break
    return SimpleNamespace(parts=done)
