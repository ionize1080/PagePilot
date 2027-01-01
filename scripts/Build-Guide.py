"""Build PagePilot's read-only English guide from versioned public inputs.

No traversal, live Office sessions, chat data or network calls during compilation.
The final field contains a short answer, optional addressable detail and ranking
class, separated by tabs. Only the Rust index is needed at runtime.
"""
import argparse
from collections import Counter
import json
from pathlib import Path
import re
import runpy
import subprocess
import unicodedata

REPO = Path(__file__).resolve().parents[1]
SCRIPTS = Path(__file__).resolve().parent / 'guide'


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def catalog():
    tools = {}
    for name in ('tool-inventory.json', 'workspace-tool-inventory.json'):
        for t in json.loads((REPO / 'docs' / name).read_text('utf8')):
            if t['name'] in tools:
                raise ValueError(t['name'])
            tools[t['name']] = t
    # Keep the local tool descriptions owned by the renderer in sync. They
    # are conditional and the serving process intersects every hit with scope.
    source = (REPO/'chatbox/agent-tools.js').read_text('utf8')
    for name, description in re.findall(r"add\('(agent_\w+)',\s*'([^'\n]+)'", source):
        tools[name] = dict(name=name, description=description)
    for name in re.findall(r"add\('(agent_\w+)'", source):
        if name not in tools:
            raise ValueError(f'Unable to read local definition {name}')
    return tools


def articles():
    tools = catalog()
    titles = set()
    bodies = set()
    rows = []

    def add(kind, aliases, names, short, detail=''):
        aliases = unicodedata.normalize('NFKC', aliases)
        topic = aliases.split(',')[0]
        if not names.split() or set(names.split()) - tools.keys():
            raise ValueError((topic, names))
        if topic.casefold() in titles or not topic or any(not x.strip() for x in aliases.split(',')):
            raise ValueError(f'Duplicate or empty title {topic!r}')
        titles.add(topic.casefold())
        short = ' '.join(short.split())
        detail = ' '.join(detail.split())
        if not short or len(short) > 450 or any(c in aliases + names + short + detail for c in '|\t\r\n'):
            raise ValueError(f'Invalid article {topic!r}: {short}')
        if (short, detail) in bodies:
            raise ValueError('Duplicate body '+topic)
        bodies.add((short, detail))
        row = f'{aliases}|{names}|{short}\t{detail}\t{kind}\n'.encode('utf8')
        if len(row) > 4030:
            raise ValueError((topic, len(row)))
        rows.append((kind, row))

    for name in ('tool-guide.txt', 'guide-workflows.txt', 'guide-errors.txt'):
        for line in (REPO/'docs'/name).read_text('utf8').splitlines():
            if line and not line.startswith('#'):
                add('error' if name == 'guide-errors.txt' else 'route', *line.split('|'))
    for name in ('contracts', 'objects', 'cases', 'composition'):
        runpy.run_path(str(SCRIPTS/(name+'.py')))['generate'](add, tools, REPO, compact)
    if tools.keys() - {line.split(b'|')[1].decode().split()[0] for _, line in rows}:
        raise ValueError('A tool has no primary entry')
    return rows


def corpus():
    return b''.join(line for _, line in articles())


def compile_index(root, data):
    return subprocess.run([root / 'native/pagepilot-core.exe', '--build-guide'],
                          input=data, stdout=subprocess.PIPE, check=True).stdout


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=REPO/'dist')
    parser.add_argument('--export', type=Path, help='Also save the exact human-readable UTF-8 input.')
    args = parser.parse_args()
    records = articles()
    data = b''.join(line for _, line in records)
    if args.export:
        args.export.write_bytes(data)
    index = compile_index(args.root, data)
    dest = args.root / 'native/guide.ppi'
    temporary = dest.with_suffix('.ppi.new')
    temporary.write_bytes(index)
    temporary.replace(dest)
    print('Guide:', len(records), 'entries,', len(data), 'bytes, index', len(index))
    print(dict(Counter(kind for kind, _ in records)))
