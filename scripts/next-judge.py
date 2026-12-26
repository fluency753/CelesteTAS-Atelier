"""Plays one .tas file on the simulator of this computer and prints what came of it, for next-judge.ts.

The file was written by a stranger. So before it is even read, this process puts itself into a fence that
everything it starts is in too: so much memory, so much time on the processor, so many processes, a low
priority, and nothing outlives it. Without the fence nothing is played.

It reads one line of JSON, says where the programs are, and prints one line of JSON. What went wrong is told
on stderr, with paths of this computer in it: that is for whoever sits here, never for the site.
"""

import ctypes
import hashlib
import json
import os
import subprocess
import sys
import traceback

PROCESSES = 12
CLOCK = 170000  # one frame


def fence_windows(memory, seconds):
    """A job object. Its handle is only here, so when this process ends, however it ends, the rest does."""

    class Basic(ctypes.Structure):
        _fields_ = [
            ('each_time', ctypes.c_int64),
            ('all_time', ctypes.c_int64),
            ('flags', ctypes.c_uint32),
            ('least', ctypes.c_size_t),
            ('most', ctypes.c_size_t),
            ('processes', ctypes.c_uint32),
            ('affinity', ctypes.c_size_t),
            ('priority', ctypes.c_uint32),
            ('scheduling', ctypes.c_uint32),
        ]

    class Limits(ctypes.Structure):
        _fields_ = [
            ('basic', Basic),
            ('io', ctypes.c_uint64 * 6),
            ('each_memory', ctypes.c_size_t),
            ('all_memory', ctypes.c_size_t),
            ('each_peak', ctypes.c_size_t),
            ('all_peak', ctypes.c_size_t),
        ]

    os_ = ctypes.WinDLL('kernel32', use_last_error=True)
    handle, dword, pointer = ctypes.c_void_p, ctypes.c_uint32, ctypes.c_void_p
    os_.CreateJobObjectW.restype = handle
    os_.CreateJobObjectW.argtypes = [pointer, ctypes.c_wchar_p]
    os_.SetInformationJobObject.argtypes = [handle, ctypes.c_int, pointer, dword]
    os_.QueryInformationJobObject.argtypes = [handle, ctypes.c_int, pointer, dword, pointer]
    os_.AssignProcessToJobObject.argtypes = [handle, handle]
    os_.GetCurrentProcess.restype = handle
    limits, size = Limits(), ctypes.sizeof(Limits)
    # time of all, processes, priority, memory of all, no window about a crash, end with the handle
    limits.basic.flags = 0x4 | 0x8 | 0x20 | 0x200 | 0x400 | 0x2000
    limits.basic.all_time = seconds * 10_000_000
    limits.basic.processes = PROCESSES
    limits.basic.priority = 0x4000  # below normal
    limits.all_memory = memory
    job = os_.CreateJobObjectW(None, None)
    for ok in (
        job,
        job and os_.SetInformationJobObject(job, 9, ctypes.byref(limits), size),
        job and os_.AssignProcessToJobObject(job, os_.GetCurrentProcess()),
    ):
        if not ok:
            raise ctypes.WinError(ctypes.get_last_error())

    def peak():
        now = Limits()
        os_.QueryInformationJobObject(job, 9, ctypes.byref(now), size, None)
        return now.all_peak

    return peak


def fence_elsewhere(memory, seconds):
    """Good enough for the tests, which play with a simulator made of paper."""
    import resource

    resource.setrlimit(resource.RLIMIT_AS, (memory, memory))
    resource.setrlimit(resource.RLIMIT_CPU, (seconds, seconds + 5))
    os.nice(10)
    return lambda: 0


def cut(want):
    """Cuts the file into parts, each from one entering of the level to the next."""
    out = os.path.join(want['room'], 'parts.json')
    done = subprocess.run(
        [sys.executable, '-I', '-B', '-X', 'utf8', want['cutter'], want['file'], out, '--finder', want['finder']],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        cwd=want['room'],
    )
    if done.returncode:
        said = done.stderr.decode('utf-8', 'replace')
        sys.stderr.write(said)
        raise MemoryError if 'MemoryError' in said else ValueError('not cut')
    with open(out, encoding='utf-8') as f:
        return json.load(f)


def rest(inputs, played):
    """A fingerprint of what was still to be pressed when it stopped, however the lines are divided."""
    out = []
    for s in map(str, inputs):
        head, _, keys = s.partition(',')
        n, keys = (int(head), keys) if head.strip().isdigit() else (1, s)
        skip = min(n, played)
        played -= skip
        keys = sorted(k.strip() for k in keys.split(',') if k.strip())
        if out and out[-1][1] == keys:
            out[-1][0] += n - skip
        elif n > skip:
            out.append([n - skip, keys])
    return hashlib.sha256(json.dumps(out).encode()).hexdigest()[:16]


def got(parts):
    """What she has at the end, each thing once: berries, the cassette, the heart, the gems of the last chapter."""
    out = []
    for part in parts:
        r = part.report
        for what in (
            *([kind, room, n] for _, kind, room, n in r['berries']),
            # Where it stops ahead of the end, those that still follow her count: they do at the end.
            *([] if part.ok else map(list, r['following'])),
            *(['gem', '', n] for _, n in r['summitGems']),
            *([name] for name in ('cassette', 'heart') if r[name]),
        ):
            if what not in out:
                out.append(what)
    return out


def play(want, cut_):
    sys.path.insert(0, want['package'])
    import sim
    import whole

    sim.EXE = want['program']
    runs = []

    class Watched(sim.Sim):
        """whole.py counts how often she dies, and this keeps where."""

        def run(self, *args, **more):
            r = super().run(*args, **more)
            runs.append((self.info, r))
            return r

    sim.Sim = Watched
    done = whole.play(cut_['parts'], want['starts'], cut_.get('fresh', False))
    parts = []
    for part, planned, (info, r) in zip(done.parts, cut_['parts'], runs, strict=False):
        room, since, deaths = info['room'], info['frame'], []
        for frame, what, more in (e[:3] for e in r.events):
            if what == 'entered':
                room, since = more, frame
            elif what == 'death':
                deaths.append([room, frame - since])
        if len(deaths) != part.report['deaths']:
            raise ValueError(f'{len(deaths)} deaths seen, {part.report["deaths"]} counted')
        parts.append(
            {
                'start': planned['start'],
                'stop': part.stop,
                'detail': part.detail or '',
                'room': part.room or '',
                'over': part.ok,
                'file': part.file_time,
                'chapter': part.chapter_time,
                'deaths': deaths,
                'leaves': sum(e[1] == 'save_quit' for e in r.events),
                'rest': rest(planned['inputs'], r.count),
            }
        )
    return {'parts': parts, 'of': len(cut_['parts']), 'got': got(done.parts)}


def main():
    want = json.loads(sys.stdin.readline())
    limits = want['memory'], want['seconds']
    peak = (fence_windows if os.name == 'nt' else fence_elsewhere)(*limits)
    step = 'cut'
    try:
        parts = cut(want)
        step = 'play'
        answer = play(want, parts)
    except Exception as e:
        traceback.clear_frames(e.__traceback__)  # what filled the memory may still be held there
        traceback.print_exc()
        full = isinstance(e, MemoryError) or peak() > want['memory'] * 0.95
        answer = {'failed': 'memory' if full else step}
    answer['peak'] = peak()
    print(json.dumps(answer), flush=True)


if __name__ == '__main__':
    main()
