"""End-to-end verification and benchmark for PagePilot v0.6.0:
- Native Rust pagepilot-core accelerator (read, search, grep, outline, scan_dir, tokens)
- Expanded format parsers (code, configs, extensionless files, EML, ICS, VCF, SRT/VTT, SVG, read-only SQLite)
- Regression fix for >4 KiB GB18030 encoding detection and global sorted pagination
- SQLite WAL mode in workspace_artifacts
- Warm --serve worker vs cold subprocess benchmark & Rust vs pure-Python benchmark
"""
import json
import os
from pathlib import Path
import sqlite3
from contextlib import closing
import subprocess
import sys
import tempfile
import time
import uuid

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / 'bridge'))


def make_workspace(ws_home: Path, root_dir: Path) -> str:
    ws_id = uuid.uuid4().hex
    (ws_home / f'{ws_id}.json').write_text(
        json.dumps({'id': ws_id, 'sources': [{'id': 'src1', 'path': str(root_dir), 'kind': 'folder', 'order': 1}]}),
        encoding='utf-8',
    )
    return ws_id


def test_formats_and_rust():
    with tempfile.TemporaryDirectory(prefix='pp-v060-test-') as tmp:
        base = Path(tmp)
        ws_home = base / 'workspaces'
        ws_home.mkdir()
        docs = base / 'project'
        docs.mkdir()
        os.environ['PAGEPILOT_WORKSPACES'] = str(ws_home)

        import native_accel
        import workspace_files as wf
        import workspace_artifacts as wa

        assert native_accel.available(), 'Expected compiled Rust pagepilot-core binary'
        info = wf.engine_status()
        assert info['engine'] == 'rust' and info['rust_available'] is True, info

        # 1. Source code & extensionless files
        (docs / 'app.py').write_text(
            'class OrderProcessor:\n'
            '    async def compute_total(self, items):\n'
            '        # NEEDLE_EXACT match\n'
            '        return sum(items)\n',
            encoding='utf-8',
        )
        (docs / 'engine.rs').write_text(
            'pub struct EngineConfig { pub workers: usize }\n'
            'pub async fn run_pipeline(cfg: EngineConfig) -> usize {\n'
            '    // NEEDLE_EXACT inside Rust\n'
            '    cfg.workers * 2\n'
            '}\n',
            encoding='utf-8',
        )
        (docs / 'types.ts').write_text(
            'export interface HarnessPlugin {\n'
            '  name: string;\n'
            '}\n'
            'export async function createPipeline(p: HarnessPlugin) {\n'
            '  return p.name;\n'
            '}\n',
            encoding='utf-8',
        )
        (docs / 'schema.sql').write_text(
            'CREATE TABLE IF NOT EXISTS invoices (\n'
            '  id INTEGER PRIMARY KEY,\n'
            '  amount REAL NOT NULL\n'
            ');\n'
            'CREATE VIEW high_value AS SELECT * FROM invoices WHERE amount > 1000;\n',
            encoding='utf-8',
        )
        (docs / 'Dockerfile').write_text(
            'FROM rust:1.80-slim\n'
            'WORKDIR /app\n'
            'ENTRYPOINT ["./pagepilot-core"]\n',
            encoding='utf-8',
        )
        # 2. >4KB GB18030 encoding bug regression test
        gb_payload = ('# ASCII padding line for encoding probe\n' * 300) + '中文校验关键词：财务汇总表_GB18030\n'
        (docs / 'legacy_gb18030.txt').write_bytes(gb_payload.encode('gb18030'))

        # 3. UTF-16 LE BOM code file
        (docs / 'config.toml').write_bytes(b'\xff\xfe' + '[server]\nport = 8080\n# NEEDLE_EXACT utf16\n'.encode('utf-16-le'))

        # 4. EML email
        (docs / 'notice.eml').write_text(
            'From: alice@example.com\n'
            'To: bob@example.com\n'
            'Subject: Q4 Audit Summary\n'
            'Date: Wed, 30 Dec 2026 10:00:00 +0800\n'
            'MIME-Version: 1.0\n'
            'Content-Type: text/plain; charset="utf-8"\n\n'
            'Please verify invoice INV-9042 before Friday.\n',
            encoding='utf-8',
        )

        # 5. ICS calendar
        (docs / 'schedule.ics').write_text(
            'BEGIN:VCALENDAR\n'
            'BEGIN:VEVENT\n'
            'SUMMARY:Architecture Review\n'
            'DTSTART:20261231T090000Z\n'
            'LOCATION:Room 402\n'
            'END:VEVENT\n'
            'END:VCALENDAR\n',
            encoding='utf-8',
        )

        # 6. VCF contact
        (docs / 'team.vcf').write_text(
            'BEGIN:VCARD\nVERSION:3.0\nFN:Dr. Lin Wei\nORG:PagePilot Labs\nEMAIL:lin@example.com\nEND:VCARD\n',
            encoding='utf-8',
        )

        # 7. SRT subtitle
        (docs / 'meeting.srt').write_text(
            '1\n00:00:01,000 --> 00:00:04,500\nWelcome to the Q4 review.\n\n'
            '2\n00:00:05,000 --> 00:00:08,200\nRevenue grew 28% year-over-year.\n',
            encoding='utf-8',
        )

        # 8. SVG vector
        (docs / 'diagram.svg').write_text(
            '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">'
            '<title>Agent Pipeline</title>'
            '<script>alert("never")</script>'
            '<text x="10" y="20">Rust Core Engine</text></svg>',
            encoding='utf-8',
        )

        # 9. Read-only SQLite database
        db_path = docs / 'metrics.sqlite'
        with closing(sqlite3.connect(db_path)) as conn:
            conn.execute('CREATE TABLE sales (region TEXT, revenue INTEGER)')
            conn.execute("INSERT INTO sales VALUES ('East', 4200), ('West', 5800)")
            conn.commit()

        ws_id = make_workspace(ws_home, docs)
        listed = wf.list_files(ws_id, 'src1:', 0, 50)
        assert listed['engine'] == 'rust', listed
        by_name = {e['name']: e for e in listed['entries']}
        assert all(by_name[n]['supported'] for n in [
            'app.py', 'engine.rs', 'types.ts', 'schema.sql', 'Dockerfile',
            'legacy_gb18030.txt', 'config.toml', 'notice.eml', 'schedule.ics',
            'team.vcf', 'meeting.srt', 'diagram.svg', 'metrics.sqlite'
        ]), by_name
        assert by_name['app.py']['category'] == 'code'
        assert by_name['config.toml']['category'] == 'config'
        assert by_name['metrics.sqlite']['category'] == 'database'
        assert by_name['notice.eml']['category'] == 'communication'
        assert by_name['meeting.srt']['category'] == 'subtitle'
        assert by_name['diagram.svg']['category'] == 'vector'

        # Verify alphabetical global sort order
        names = [e['name'] for e in listed['entries']]
        assert names == sorted(names, key=lambda s: (s.casefold(), s)), names

        # Verify Rust read + UTF-16 read + >4KB GB18030 fallback read
        py_read = wf.read_file(ws_id, by_name['app.py']['id'], start=1, count=10,
                               expected_revision=by_name['app.py']['revision'])
        assert py_read['engine'] == 'rust' and 'OrderProcessor' in py_read['units'][0]['text']

        toml_read = wf.read_file(ws_id, by_name['config.toml']['id'], start=1, count=10)
        assert toml_read['engine'] == 'rust' and toml_read['encoding'] == 'utf-16-le'
        assert any('port = 8080' in u['text'] for u in toml_read['units'])

        gb_read = wf.read_file(ws_id, by_name['legacy_gb18030.txt']['id'], start=298, count=10)
        assert gb_read['engine'] == 'python'
        assert any('财务汇总表_GB18030' in u['text'] for u in gb_read['units']), gb_read

        # Verify symbol outlines (Rust + SQLite)
        py_out = wf.outline_file(ws_id, by_name['app.py']['id'])
        assert py_out['mode'] == 'symbols' and py_out['engine'] == 'rust'
        assert {e['name'] for e in py_out['entries']} >= {'OrderProcessor', 'compute_total'}

        rs_out = wf.outline_file(ws_id, by_name['engine.rs']['id'])
        assert rs_out['mode'] == 'symbols' and any(e['kind'] == 'struct' for e in rs_out['entries'])

        ts_out = wf.outline_file(ws_id, by_name['types.ts']['id'])
        assert ts_out['mode'] == 'symbols' and {e['name'] for e in ts_out['entries']} >= {'HarnessPlugin', 'createPipeline'}

        sql_out = wf.outline_file(ws_id, by_name['schema.sql']['id'])
        assert sql_out['mode'] == 'symbols' and {e['kind'] for e in sql_out['entries']} >= {'table', 'view'}

        docker_out = wf.outline_file(ws_id, by_name['Dockerfile']['id'])
        assert docker_out['mode'] == 'symbols' and docker_out['language'] == 'dockerfile'

        db_out = wf.outline_file(ws_id, by_name['metrics.sqlite']['id'])
        assert db_out['mode'] == 'tables' and db_out['entries'][0]['name'] == 'sales' and db_out['entries'][0]['rows'] == 2

        # Verify rich parsers: EML, ICS, VCF, SRT, SVG, SQLite
        eml_read = wf.read_file(ws_id, by_name['notice.eml']['id'], start=1, count=5)
        assert 'Q4 Audit Summary' in eml_read['units'][0]['text'] and 'INV-9042' in eml_read['units'][1]['text']

        ics_read = wf.read_file(ws_id, by_name['schedule.ics']['id'], start=1, count=5)
        assert 'Architecture Review' in ics_read['units'][0]['text']

        vcf_read = wf.read_file(ws_id, by_name['team.vcf']['id'], start=1, count=5)
        assert 'Dr. Lin Wei' in vcf_read['units'][0]['text']

        srt_read = wf.read_file(ws_id, by_name['meeting.srt']['id'], start=1, count=5)
        assert '00:00:01,000' in srt_read['units'][0]['location'] and '28%' in srt_read['units'][1]['text']

        svg_read = wf.read_file(ws_id, by_name['diagram.svg']['id'], start=1, count=5)
        svg_joined = ' '.join(u['text'] for u in svg_read['units'])
        assert 'Agent Pipeline' in svg_joined and 'Rust Core Engine' in svg_joined and 'alert' not in svg_joined

        db_read = wf.read_file(ws_id, by_name['metrics.sqlite']['id'], start=1, count=5)
        db_joined = '\n'.join(u['text'] for u in db_read['units'])
        assert 'CREATE TABLE sales' in db_joined and '5800' in db_joined
        # Verify immutable read-only left no WAL/SHM next to user DB
        assert not (docs / 'metrics.sqlite-wal').exists()

        # Verify multi-file Rust workspace_grep
        grep_res = wf.grep_files(ws_id, 'NEEDLE_EXACT', whole_word=True, context_lines=1)
        assert grep_res['engine'] == 'rust'
        assert grep_res['files_matched'] == 3, grep_res
        assert len(grep_res['hits']) == 3 and all('before' in h and 'after' in h for h in grep_res['hits'])

        # Verify whole_word rejection
        grep_none = wf.grep_files(ws_id, 'NEEDLE', whole_word=True)
        assert len(grep_none['hits']) == 0

        # Verify workspace_artifacts WAL mode
        art_key = str(uuid.uuid4())
        res = wa.artifact(ws_id, 'append', key=art_key, index=0, text='verified segment', cursor=None, label='test')
        assert res['saved'] is True
        db_file = ws_home / '.tasks' / f'{ws_id}.artifacts.sqlite3'
        with closing(sqlite3.connect(db_file)) as conn:
            mode = conn.execute('PRAGMA journal_mode').fetchone()[0]
            assert mode.lower() == 'wal', mode

        # Verify workspace_files.py --serve persistent NDJSON mode
        proc = subprocess.Popen(
            [sys.executable, str(REPO / 'bridge' / 'workspace_files.py'), '--serve'],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env={**os.environ, 'PAGEPILOT_WORKSPACES': str(ws_home)},
        )
        try:
            for req in [
                {'operation': 'engine', 'arguments': {}},
                {'operation': 'grep', 'arguments': {'workspace_id': ws_id, 'query': 'NEEDLE_EXACT'}},
            ]:
                proc.stdin.write((json.dumps(req) + '\n').encode('utf-8'))
                proc.stdin.flush()
                reply = json.loads(proc.stdout.readline().decode('utf-8'))
                assert 'result' in reply and reply['result']['engine'] == 'rust', reply
        finally:
            proc.stdin.close()
            proc.wait(timeout=5)

    print('PASS Rust accelerator, 13 extended formats, >4KB GB18030 fallback, symbol outline, grep, WAL & --serve mode')


def run_benchmark():
    with tempfile.TemporaryDirectory(prefix='pp-v060-bench-') as tmp:
        base = Path(tmp)
        ws_home = base / 'workspaces'
        ws_home.mkdir()
        corpus = base / 'corpus'
        corpus.mkdir()
        os.environ['PAGEPILOT_WORKSPACES'] = str(ws_home)

        # Create 150 realistic source files (~350 lines each = ~52,500 lines total) + 1 large 50,000-line file
        sample_block = (
            'export class ServiceWorkerNode {\n'
            '  async executeStep(stepId: number, payload: string): Promise<number> {\n'
            '    const digest = payload.length * stepId;\n'
            '    return digest;\n'
            '  }\n'
            '}\n'
        )
        for i in range(150):
            extra = '\n// TARGET_AUDIT_MARKER_2026_Q4\n' if i % 15 == 0 else '\n'
            (corpus / f'module_{i:03d}.ts').write_text(sample_block * 55 + extra, encoding='utf-8')

        big_file = corpus / 'monolith.py'
        big_lines = [f'def handler_{i}(x):\n    return x + {i}\n' for i in range(25000)]
        big_lines.append('def final_target_symbol():\n    return "FOUND_AT_50000"\n')
        big_file.write_text(''.join(big_lines), encoding='utf-8')

        ws_id = make_workspace(ws_home, corpus)
        import native_accel
        import workspace_files as wf

        listing = wf.list_files(ws_id, 'src1:', 0, 100)
        # Find monolith.py id
        mono_id = None
        cur = 0
        while cur is not None:
            pg = wf.list_files(ws_id, 'src1:', cur, 100)
            for e in pg['entries']:
                if e['name'] == 'monolith.py':
                    mono_id = e['id']
            cur = pg['next_cursor']
        assert mono_id is not None

        def bench(label, fn, runs=5):
            # Warmup
            fn()
            t0 = time.perf_counter()
            for _ in range(runs):
                out = fn()
            dt = (time.perf_counter() - t0) * 1000 / runs
            return dt, out

        # Rust timings
        os.environ.pop('PAGEPILOT_DISABLE_RUST', None)
        native_accel._BIN_CHECKED = False
        rust_read_ms, r1 = bench('rust_read', lambda: wf.read_file(ws_id, mono_id, start=49990, count=15))
        rust_search_ms, r2 = bench('rust_search', lambda: wf.search_file(ws_id, mono_id, 'FOUND_AT_50000', start=49600, scan_units=500))
        rust_grep_ms, r3 = bench('rust_grep', lambda: wf.grep_files(ws_id, 'TARGET_AUDIT_MARKER_2026_Q4', max_hits=40))
        rust_outline_ms, r4 = bench('rust_outline', lambda: wf.outline_file(ws_id, mono_id, start=1, count=40))
        assert r1['engine'] == 'rust' and r2['engine'] == 'rust' and r2['hits'] and r3['engine'] == 'rust' and r4['engine'] == 'rust'

        # Pure Python timings (with Rust disabled)
        os.environ['PAGEPILOT_DISABLE_RUST'] = '1'
        native_accel._shutdown()
        native_accel._BIN_CHECKED = False
        py_read_ms, p1 = bench('py_read', lambda: wf.read_file(ws_id, mono_id, start=49990, count=15))
        py_search_ms, p2 = bench('py_search', lambda: wf.search_file(ws_id, mono_id, 'FOUND_AT_50000', start=49600, scan_units=500))
        py_grep_ms, p3 = bench('py_grep', lambda: wf.grep_files(ws_id, 'TARGET_AUDIT_MARKER_2026_Q4', max_hits=40))
        py_outline_ms, p4 = bench('py_outline', lambda: wf.outline_file(ws_id, mono_id, start=1, count=40))
        assert p1['engine'] == 'python' and p2['hits'] and p3['engine'] == 'python'

        # Restore Rust and benchmark cold single-shot Python spawn vs warm --serve worker (20 calls)
        os.environ.pop('PAGEPILOT_DISABLE_RUST', None)
        native_accel._BIN_CHECKED = False
        req_payload = json.dumps({'operation': 'list', 'arguments': {'workspace_id': ws_id, 'directory_id': 'src1:', 'cursor': 0, 'limit': 40}})

        t0 = time.perf_counter()
        for _ in range(10):
            subprocess.run(
                [sys.executable, str(REPO / 'bridge' / 'workspace_files.py')],
                input=req_payload.encode(),
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                check=True,
            )
        cold_ms = (time.perf_counter() - t0) * 1000 / 10

        proc = subprocess.Popen(
            [sys.executable, str(REPO / 'bridge' / 'workspace_files.py'), '--serve'],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )
        try:
            proc.stdin.write((req_payload + '\n').encode())
            proc.stdin.flush()
            proc.stdout.readline()
            t0 = time.perf_counter()
            for _ in range(20):
                proc.stdin.write((req_payload + '\n').encode())
                proc.stdin.flush()
                proc.stdout.readline()
            warm_ms = (time.perf_counter() - t0) * 1000 / 20
        finally:
            proc.stdin.close()
            proc.wait(timeout=5)

        print(json.dumps({
            'deep_read_50k_lines': {'rust_ms': round(rust_read_ms, 2), 'python_ms': round(py_read_ms, 2), 'speedup': round(py_read_ms / max(0.01, rust_read_ms), 2)},
            'single_search_50k': {'rust_ms': round(rust_search_ms, 2), 'python_ms': round(py_search_ms, 2), 'speedup': round(py_search_ms / max(0.01, rust_search_ms), 2)},
            'multi_file_grep_150': {'rust_ms': round(rust_grep_ms, 2), 'python_ms': round(py_grep_ms, 2), 'speedup': round(py_grep_ms / max(0.01, rust_grep_ms), 2)},
            'symbol_outline_50k': {'rust_ms': round(rust_outline_ms, 2), 'python_ms': round(py_outline_ms, 2), 'speedup': round(py_outline_ms / max(0.01, rust_outline_ms), 2)},
            'worker_rpc_list': {'warm_serve_ms': round(warm_ms, 2), 'cold_spawn_ms': round(cold_ms, 2), 'speedup': round(cold_ms / max(0.01, warm_ms), 2)},
        }, indent=2))


if __name__ == '__main__':
    test_formats_and_rust()
    run_benchmark()
