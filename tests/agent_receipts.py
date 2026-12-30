"""Check real worker receipts and subsequent publications on an isolated workspace."""
import asyncio
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import json
import uuid

from openpyxl import load_workbook

repo = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(repo/'bridge'))
from workspace_server import worker


async def exercise(root):
    wid = uuid.uuid4().hex
    os.environ['PAGEPILOT_WORKSPACES'] = str(root)
    (root/(wid+'.json')).write_text(json.dumps(dict(id=wid, sources=[])),encoding='utf8')
    results = root/'results'/wid

    async def rejected(operation, args, contains):
        try:
            await worker(operation, dict(workspace_id=wid, **args))
        except ValueError as error:
            assert str(error).startswith('[PP_NO_COMMIT]'), error
            assert contains in str(error) and '已取消' not in str(error), error
        else:
            raise AssertionError('unexpected commit')
        assert not list(results.glob('*.xlsx'))

    await rejected('analyze', dict(columns=['Units'], rows=[[4],[7]], metrics=[dict(column='Missing', op='sum')]), '指标')
    await rejected('excel_edit', dict(actions=[dict(op='verify', sheet='Sheet1',range='A1:A1')]), '核对区域为空')
    good = await worker('analyze',dict(workspace_id=wid, columns=['Units'], rows=[[4],[7]],
                                       metrics=[dict(column='Units', op='sum',name='total')]))
    assert good['saved'] and good['result_preview']==[[11]]
    book, = list(results.glob('*.xlsx'))
    assert book.name==good['name']
    assert load_workbook(book, data_only=True)['分组汇总']['A2'].value==11
    print('PASS worker preflight failure, real empty Excel verification rollback, single corrected file and cached total')


if __name__=='__main__':
    (repo/'.temp').mkdir(exist_ok=True)
    with TemporaryDirectory(prefix='receipt-', dir=repo/'.temp') as tmp:
        asyncio.run(exercise(Path(tmp)))
