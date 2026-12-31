"""Cold/warm isolation and untrusted format boundaries (offline)."""
import asyncio
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bridge'))
import workspace_files as files
import workspace_server as server
import format_parsers as formats


class Workspace(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name)
        self.root = self.home / 'input'
        self.root.mkdir()
        self.wid, self.folder = uuid.uuid4().hex, uuid.uuid4().hex
        os.environ['PAGEPILOT_WORKSPACES'] = str(self.home)
        self.grant = self.home / (self.wid + '.json')
        self.grant.write_text(json.dumps(dict(id=self.wid, sources=[
            dict(id=self.folder, path=str(self.root), kind='folder')])), encoding='utf-8')

    def test_late_legacy_and_crlf(self):
        path = self.root / 'mixed.txt'
        lines = ['row ' + str(i) for i in range(12000)] + ['财务汇总']
        path.write_bytes('\r\n'.join(lines).encode('gb18030'))
        self.assertEqual([x.rstrip('\n') for _, x in files.units(path)], lines)
        path.write_bytes(('a\r\nb\rc\n' + '重' * 4097).encode())
        listed = files.list_files(self.wid, self.folder + ':')['entries'][0]
        chunks = files.read_file(self.wid, listed['id'], count=10, max_chars=15000,
                                 expected_revision=listed['revision'])
        self.assertEqual([x['text'] for x in chunks['units']], [s for _, s in files.units(path)])
        path.write_text('new', encoding='utf-8')
        with self.assertRaises(ValueError):
            files.read_file(self.wid, listed['id'], expected_revision=listed['revision'])

    def test_views_and_journals(self):
        db = self.root / '测试 #1.db'
        with closing(sqlite3.connect(db)) as conn:
            conn.executescript('CREATE TABLE t(payload BLOB); INSERT INTO t VALUES(zeroblob(3000000));'
                               'CREATE VIEW nested AS SELECT * FROM nested;')
        old = db.stat().st_mtime_ns
        rows, total = formats.sqlite_outline(db)
        self.assertEqual(total, 2)
        self.assertEqual([x['rows'] for x in rows], [1, None])
        text = str(list(formats.sqlite_units(db)))
        self.assertIn('schema only', text)
        self.assertIn('too large', text)
        self.assertEqual(old, db.stat().st_mtime_ns)
        wal = Path(str(db) + '-wal')
        self.assertFalse(wal.exists())
        wal.touch()
        with self.assertRaises(ValueError):
            formats.sqlite_outline(db)

    async def test_recheck_grants_and_termination(self):
        worker = server._WarmWorker()
        args = dict(workspace_id=self.wid, directory_id=self.folder + ':')
        try:
            self.assertEqual((await worker.execute('list', args, 15))['result']['entries'], [])
            proc = worker.proc
            (self.root / 'visible.md').write_text('sample')
            (self.root / '.env').write_text('hidden')
            page = (await worker.execute('list', args, 15))['result']
            self.assertEqual([x['name'] for x in page['entries']], ['visible.md'])
            self.assertIs(proc, worker.proc)
            self.assertIn('error', await worker.execute('analyze', {}, 15))
            self.grant.write_text(json.dumps(dict(id=self.wid, sources=[])))
            self.assertIn('error', await worker.execute('list', args, 15))
            pending = asyncio.create_task(worker.execute('list', args, 15))
            await asyncio.sleep(0)
            pending.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await pending
            self.assertIsNone(worker.proc)
            self.assertIsNotNone(proc.returncode)
            self.assertIn('result', await worker.execute('engine', {}, 15))
            self.assertIsNot(proc, worker.proc)
        finally:
            await worker.close()


if __name__ == '__main__':
    unittest.main()
