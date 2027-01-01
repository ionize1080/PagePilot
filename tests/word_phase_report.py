"""Summarize private WordCorrections runs without including any document text.

Set PAGEPILOT_WORD_PERF=1 for the test host. Capture one test's output per
file, then run python tests/word_phase_report.py [--native] run1.log run2.log.
"""
import argparse
from collections import defaultdict
from datetime import datetime
import json
import math
from pathlib import Path
import re
from statistics import median


def stats(times):
    values = sorted(times)
    return dict(n=len(values), total_ms=round(sum(values), 2), p50_ms=round(median(values), 2),
                p95_ms=round(values[math.ceil(len(values)*.95)-1], 2), max_ms=round(values[-1], 2))


def report(path, native=False):
    output = path.read_text('utf-8-sig')
    qa = next(line[3:].strip() for line in output.splitlines() if line.startswith('QA '))
    directory = Path(qa) / 'LogDirectory'
    phases, tools = defaultdict(list), defaultdict(list)
    transport = defaultdict(list)
    shortcuts = defaultdict(int)
    stamps = []
    for file in directory.glob('*.jsonl'):
        for line in file.read_text('utf-8-sig').splitlines():
            e = json.loads(line)
            stamps.append(datetime.fromisoformat(e['utc']))
            detail = e['detail']
            if e['eventName']=='host.rpc':
                for key,value in re.findall(r'(connect_ms|send_ms|wait_ms|tx|rx)=([0-9.]+)',detail):
                    transport[key].append(float(value))
            if detail.startswith(('snapshot.expected.cached','snapshot.reuse ','snapshot.identical','snapshot.fallback')):
                shortcuts[detail.split()[0]]+=1
            m = re.fullmatch(r'word\.phase ([A-Za-z.]+) ms=([0-9.]+)', detail)
            if m:
                phases[m[1]].append(float(m[2]))
            if e['eventName'] == 'tool.returned':
                m = re.match(r'([a-z_0-9]+) ms=([0-9.]+)', detail)
                if m:
                    tools[m[1]].append(float(m[2]))
    if not stamps or not tools or 'snapshot.export' not in phases:
        raise ValueError('Missing host timings. Run WordCorrections with PAGEPILOT_WORD_PERF=1.')
    sampled = re.search(r'New Excel PIDs sampled during test: (\d+)', output)
    if native:
        if not any(label in output for label in ('PASS 10 charts', 'PASS large chart')):
            raise ValueError('The chart readback did not pass')
        if not sampled or int(sampled[1]):
            raise ValueError('Expected an isolated run without new Excel processes')
        if not phases.get('chart.rust') or set(phases) & {'chart.add', 'chart.book', 'chart.reopen', 'chart.activate'}:
            raise ValueError('Expected the Rust path for every chart')
        if len(phases['chart.insert']) != len(phases['chart.rust']):
            raise ValueError('Generation and insertion counts differ')
    return dict(run=path.stem, seconds=round((max(stamps)-min(stamps)).total_seconds(), 3),
                host_rpc={k:stats(v) if k.endswith('_ms') else int(sum(v)) for k,v in transport.items()},
                snapshots=dict(shortcuts),
                sampled_new_excel=int(sampled[1]) if sampled else None,
                tools={k: stats(v) for k, v in sorted(tools.items())},
                phases={k: stats(v) for k, v in sorted(phases.items())})


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('logs', nargs='+', type=Path)
    cli.add_argument('--native', action='store_true')
    cli.add_argument('--out', type=Path)
    args = cli.parse_args()
    results = [report(log, args.native) for log in args.logs]
    text = json.dumps(results, indent=2)
    if args.out:
        args.out.write_text(text+'\n', encoding='utf-8')
    else:
        print(text)
