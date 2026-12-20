"""Measure interactive Pi through a PTY. Only JSONL goes to stdout."""

import argparse
import fcntl
import json
import os
from pathlib import Path
import pty
import re
import select
import signal
import struct
import subprocess
import sys
import tempfile
import termios
from time import monotonic, sleep
import uuid


ROOT = Path(__file__).resolve().parents[2]
SCRATCH = ROOT / '.amp/in/orb-backup'
CLI = ROOT / 'node_modules/.bin/pi'
EXTENSIONS = ROOT / 'pi/extensions'
MODES = ['raw', 'features', 'full']
EXTRAS = ['prompt', 'transcript']


def selected(mode):
    names = {entry.parent.name for entry in EXTENSIONS.glob('*/index.ts')}
    for decoration, aliases in [('prompt', {'project-path', 'ui-prompt'}),
                                ('transcript', {'tool-preview', 'ui-transcript'})]:
        if len(names & aliases) != 1:
            raise ValueError(f'Expected one of {aliases} in {EXTENSIONS}')
        if mode not in ('full', decoration):
            names -= aliases
    return sorted(names) if mode != 'raw' else []


def environment(d, exe):
    return dict(HOME=str(d), TMPDIR=str(d), PATH=f"{exe.parent}:{os.environ['PATH']}",
                PI_CODING_AGENT_DIR=str(d), PI_OFFLINE='1', TERM='xterm-256color',
                LANG='C.UTF-8', GIT_CEILING_DIRECTORIES=str(SCRATCH),
                PI_INTERCOM_SCOPE_ID=str(uuid.uuid4()))


def verify(runtime, exe):
    # Probe the actual extension host once, never instrument timed launches.
    with tempfile.TemporaryDirectory(dir=SCRATCH) as td:
        d = Path(td)
        env = environment(d, exe)
        version = subprocess.check_output([exe, '--version'], cwd=d, env=env, text=True).strip()
        probe = d / 'probe.ts'
        probe.write_text('''import { writeFileSync } from 'node:fs';
export default function () {
  writeFileSync('runtime.json', JSON.stringify({exe: process.execPath, versions: process.versions}));
  process.exit(0);
}
''')
        subprocess.run([exe, '--approve', '--no-context-files', '--mode', 'rpc', '-e', probe],
                       cwd=d, env=env, stdin=subprocess.DEVNULL, stdout=sys.stderr,
                       check=True, timeout=15)
        host = json.loads((d / 'runtime.json').read_text())
        versions = host['versions']
        if runtime == 'binary':
            if not versions.get('bun') or not exe.samefile(host['exe']):
                raise ValueError(f'{exe} is not a standalone Bun-compiled Pi')
            engine = 'bun'
        else:
            if versions.get('bun') or not versions.get('node'):
                raise ValueError(f'{exe} is not running on Node.js')
            engine = 'node'
        print(f'{runtime}: {exe} Pi {version}, {engine} {versions[engine]}', file=sys.stderr)
        return version


def fixture(d, tools):
    stamp = '2026-01-01T12:00:00.000Z'
    rows = [dict(type='session', version=3, id=str(uuid.uuid4()), timestamp=stamp, cwd=str(d))]

    def message(role, content, **other):
        rows.append(dict(type='message', id=f'{len(rows):08x}', timestamp=stamp,
                         parentId=rows[-1]['id'] if len(rows) > 1 else None,
                         message=dict(role=role, content=content, timestamp=1767268800000, **other)))

    usage = dict(input=10, output=5, cacheRead=0, cacheWrite=0, totalTokens=15,
                 cost=dict(input=0, output=0, cacheRead=0, cacheWrite=0, total=0))
    model = dict(api='openai-completions', provider='fixture', model='fake', usage=usage)
    message('user', 'Check the project.')
    for i in range(tools):
        call = dict(type='toolCall', id=f'cmd{i}', name='bash', arguments=dict(command=f'echo sample-{i}'))
        message('assistant', [call], stopReason='toolUse', **model)
        message('toolResult', [dict(type='text', text=f'sample-{i}')],
                toolCallId=call['id'], toolName='bash', isError=False)
    message('assistant', [dict(type='text', text='Replay complete.')], stopReason='stop', **model)
    (d / 'fixtures').mkdir()
    (d / 'fixtures/replay.jsonl').write_text(''.join(json.dumps(x, separators=(',', ':')) + '\n' for x in rows))


def size(fd, width):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', 30, width, 0, 0))


def clean(buf):
    text = re.sub(r'\x1b\[[0-9;?<>]*[a-zA-Z]|\x1b\][^\x07]*\x07', '', buf.decode(errors='replace'))
    return ' '.join(text.split())


def frame(fd, start, marker):
    buf = b''
    while monotonic() - start < 10:
        if not select.select([fd], [], [], 1)[0]:
            continue
        try:
            chunk = os.read(fd, 65536)
        except OSError as error:
            raise RuntimeError(f'Lost PTY waiting for {marker!r}: {clean(buf)[-1600:]}') from error
        if not chunk:
            raise EOFError(clean(buf)[-1600:])
        buf += chunk
        if marker in buf and b'\x1b[?2026l' in buf[buf.index(marker):]:
            return round((monotonic() - start) * 1000, 3), buf
    raise TimeoutError(f'Missing frame for {marker!r}: {clean(buf)[-1600:]}')


def settle(fd, seconds):
    sleep(seconds)
    while select.select([fd], [], [], 0)[0]:
        if not os.read(fd, 65536):
            raise EOFError('Pi exited')


def run(runtime, exe, mode, tools, smoke):
    with tempfile.TemporaryDirectory(dir=SCRATCH) as td:
        d = Path(td)
        env = environment(d, exe)
        names = selected(mode)
        packages = []
        if mode == 'full':
            packages = [str(ROOT)]
        elif mode != 'raw':
            paths = [f'pi/extensions/{name}/index.ts' for name in names]
            packages = [dict(source=str(ROOT), extensions=paths, skills=[], prompts=[])]
        settings = dict(tuiMode='fullscreen', theme='dark', packages=packages)
        (d / 'settings.json').write_text(json.dumps(settings))
        provider = dict(api='openai-completions', baseUrl='http://127.0.0.1:1/v1',
                        apiKey='fixture', models=[dict(id='fake')])
        (d / 'models.json').write_text(json.dumps(dict(providers=dict(fixture=provider))))
        fixture(d, tools)
        args = [exe, '--approve', '--no-context-files', '--no-skills', '--no-prompt-templates',
                '--model', 'fixture/fake', '--session', './fixtures/replay.jsonl']
        start = monotonic()
        pid, fd = pty.fork()
        if not pid:
            try:
                size(1, 100)
                os.chdir(d)
                os.execve(exe, args, env)
            finally:
                os._exit(127)
        try:
            elapsed, buf = frame(fd, start, b'Replay')
            text = clean(buf)
            if 'Replay complete.' not in text or '[Extension issues]' in text:
                raise RuntimeError(text)
            if tools:
                expected = '120 commands' if mode in ('full', 'transcript') else 'sample-119'
                if expected not in text:
                    raise RuntimeError(f'Expected {expected}: {text}')
            elif any((name in text) != (name in names) for name in selected('full')):
                raise RuntimeError(f'Expected extensions {names}: {text}')
            settle(fd, .32)
            result = dict(runtime=runtime, mode=mode, tools=tools, open=elapsed, keys=[], resize=[])
            draft = b''
            for c in 'zabcdefghijklmnopqrstuvwx'[:4 if smoke else 25]:
                draft += c.encode()
                start = monotonic()
                os.write(fd, c.encode())
                result['keys'].append(frame(fd, start, draft)[0])
                settle(fd, .04)
            for width in [48, 100] * (1 if smoke else 6):
                start = monotonic()
                size(fd, width)
                result['resize'].append(frame(fd, start, b'zabc')[0])
                settle(fd, .07)
            return result
        finally:
            os.kill(pid, signal.SIGTERM)
            os.close(fd)
            os.waitpid(pid, 0)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', required=True, type=Path, help='Official compiled Pi executable')
    parser.add_argument('--split', action='store_true', help='Also measure each decoration separately')
    parser.add_argument('--smoke', action='store_true', help='One round with four keys and two resizes')
    args = parser.parse_args()
    SCRATCH.mkdir(parents=True, exist_ok=True)
    runtimes = [('node', CLI), ('binary', args.binary.resolve(strict=True))]
    if len({verify(rt, exe) for rt, exe in runtimes}) != 1:
        parser.error('Use matching Pi versions')
    modes = MODES + (EXTRAS if args.split else [])
    for i in range(1 if args.smoke else 6):
        k = i % len(modes)
        order = modes[k:] + modes[:k]
        if i >= 3:
            order.reverse()
        for rt, exe in runtimes[::1 if i % 2 == 0 else -1]:
            for tools in (0, 120):
                for mode in order:
                    print(json.dumps(run(rt, exe, mode, tools, args.smoke)), flush=True)
