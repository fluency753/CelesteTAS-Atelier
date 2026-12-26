"""Stands in for the simulator: does what the comments of the file say, see whole_tas.py."""

import json
import os
import time
from types import SimpleNamespace

EXE = None


class Sim:
    def __init__(self, path, mod_options=None, save=None):
        assert EXE, 'nobody said where the program is'
        self.info = {'room': 'before', 'frame': 100}

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def run(self, inputs, **_):
        n, rooms, orders = json.loads(inputs[0])
        since = dict(rooms)
        stop, detail, room, seen = 'complete', 'Completed', rooms[-1][0], []
        report = {'berries': [], 'following': [], 'summitGems': [], 'cassette': None, 'heart': None}
        for order, *more in orders:
            if order == 'die':
                seen.append((100 + since[more[0]] + int(more[1]), 'death', None))
            elif order == 'leave':
                seen.append((100, 'save_quit', None))
            elif order in ('done', 'return_to_map', 'unsupported', 'cutscene'):
                stop, detail, room = order, 'ch9_end_golden' if order == 'cutscene' else '', more[0]
            elif order == 'berry':
                report['berries'].append([200, more[0], more[1], int(more[2])])
            elif order == 'follow':
                report['following'].append([more[0], more[1], int(more[2])])
            elif order in ('cassette', 'heart'):
                report[order] = 200
            elif order == 'gem':
                report['summitGems'].append([200, int(more[0])])
            elif order == 'raise':
                raise RuntimeError('cannot open ' + os.path.abspath(__file__))
            elif order == 'hang':
                time.sleep(600)
            elif order == 'spin':
                while True:
                    pass
            elif order == 'eat':
                held = []
                while True:
                    held.append(bytearray(50_000_000))
            elif order == 'crash':
                os._exit(3)
        events = [(100 + at, 'entered', name) for name, at in rooms]
        events = sorted(events + seen, key=lambda e: e[0])
        report['deaths'] = sum(e[1] == 'death' for e in seen)
        return SimpleNamespace(stop=stop, detail=detail, room=room, events=events, n=n, count=1, report=report)
