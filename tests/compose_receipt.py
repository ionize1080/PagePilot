"""Drop an MCP response and assert that only read-only recovery runs."""
import importlib.util
from pathlib import Path
from uuid import UUID

spec = importlib.util.spec_from_file_location('bridge', Path(__file__).resolve().parents[1]/'bridge/server.py')
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)
bridge.event = lambda *a: None
name = 'word_live_add_table'
snapshot = dict(window=23, id='word', hash='before')
complete = dict(operation=name, verified=True, count=1, status='completed')
doc = dict(path='synthetic.docx')


def trial(first, fallback, expected):
    calls = []

    def native(tool, arguments):
        calls.append((tool, arguments))
        value = first if tool == 'compose_apply' else fallback
        if isinstance(value, Exception):
            raise value
        return value

    bridge.native = native
    try:
        result = bridge.compose(name, dict(rows=3), doc, snapshot)
        assert expected == 'ok' and result == complete
    except bridge.ToolError as error:
        assert str(error).startswith(expected), str(error)
    assert [t for t, _ in calls] == ['compose_apply'] + (['compose_receipt'] if fallback is not None else [])
    args = calls[0][1]
    assert UUID(args['request']).version == 4
    if fallback is not None:
        assert calls[1][1] == dict(tool=name, request=args['request'], snapshot=snapshot)


trial(complete, None, 'ok')
trial(dict(status='not_applied', code='CHANGED'), None, '[PP_NO_COMMIT] WORD_CHANGED')
trial(EOFError(), dict(status='not_applied', rollbackVerified=True), '[PP_NO_COMMIT] WORD_ROLLED_BACK')
for error in (EOFError(), ValueError(), OSError(), RuntimeError(), None, {}):
    trial(error, complete, 'ok')
for lost in (OSError(), {}, dict(status='recovery_required'), dict(complete, operation='other'),
             dict(complete, verified=False), dict(complete, count=True), dict(complete, count=0)):
    trial(EOFError(), lost, '[PP_UNCONFIRMED]')
print('PASS 16 receipt scenarios, no write replay')

import asyncio
from types import SimpleNamespace


async def preflight_failures():
    doc=dict(path='proof.docx', id='one', window=23, hash='h', tracking=False,
             selection=dict(start=0,end=0,story=1))
    valid=dict(document=doc)
    for failure in [None, {}, {'document':{}}, {'document':{'path':'proof.docx'}}, OSError(), RuntimeError('')]:
        for at in ['before','check','approval','after']:
            calls=[]
            def host(action, **kw):
                key='before' if not calls else 'after' if action=='fingerprint' else 'approval' if action=='approve' else 'check'
                calls.append(key)
                if action=='native':
                    assert kw['name']=='compose_check',kw
                if key==at:
                    if isinstance(failure,Exception):
                        raise failure
                    return failure
                return {'check':dict(status='ready'),'approval':dict(approved=True)}.get(key,valid)
            bridge.host=host
            bridge.native=lambda tool,a:host('native', name=tool)
            msg=SimpleNamespace(message=SimpleNamespace(name='word_live_insert_paragraphs',
                arguments={'position':'end','paragraphs':['Caption']}))
            try:
                await bridge.Approval().execute(msg,None)
            except bridge.ToolError as e:
                assert str(e)=='[PP_NO_COMMIT] WORD_PREFLIGHT',str(e)
            else:
                raise AssertionError(at)
            assert calls[-1]==at
    print('PASS 24 malformed/null/failing preflight responses before dispatch')


asyncio.run(preflight_failures())
