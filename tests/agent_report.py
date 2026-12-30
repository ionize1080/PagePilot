"""Assemble a local, self-contained comparison using only independently verified runs."""
from pathlib import Path
import json
import shutil
import sys

repo = Path(__file__).resolve().parents[1]
temp = repo / '.temp'
out = Path(sys.argv[1]) if len(sys.argv) > 1 else repo.parent / 'outputs/PagePilot-0.5.3/验收样例'
out.mkdir(exist_ok=True, parents=True)


def load(p):
    return json.loads(p.read_text(encoding='utf-8-sig'))


def measurements(kind, provider):
    if kind == 'long':
        log = temp / 'compare-053' / (provider + '-long.log')
        path = temp / log.read_text(encoding='utf-8-sig').split()[1] / 'summary.json'
        data = load(path)
        result = data['summary']
        assert result['ordered'] and result['answerMatches'] and result['pages'] == result['unique'] == 257
        assert result['reported'] == result['steps'] == 258 and result['finishes'] == 1
        samples = [dict(kind='main' if v['primary'] else 'summary', ms=v['elapsedMs'],
                        **{k: v[k] for k in ('input', 'output', 'cached', 'prefix', 'remoteMs')}) for v in data['cacheLog']]
        row = dict(model=result['modelId'], files=257, window=32768, appendOnly=result['appendOnly'])
    else:
        base = temp / ('agent-' + kind) / provider
        result, timing = load(base / 'verified.json'), load(base / 'timing.json')
        assert result['model'] == timing['model'] and result['elapsedMs'] == timing['elapsedMs']
        assert result['unchanged'] == 324 and result['tickets'] == 320 and result['images'] == 0
        assert result['updates'] and all(result['updates'])
        assert [result[k] for k in ('total','void','hold')] == [1582724,47112,28507]
        samples = timing['samples']
        row = dict(model=result['model'],files=324,window=49152,links={},
                   **{k:result[k] for k in ('peak','tickets','images','formulas','sheets','total','void','hold')})
        if kind == 'packed':
            row['packed'] = result['packed']
        workspace = load(base/'session-1.json')['task']['workspace']
        assert workspace.isalnum()
        for key in ('report','paper','appendix'):
            filename = result[key]
            assert Path(filename).name == filename and Path(filename).suffix in ('.docx','.xlsx')
            folder = 'results' if key=='paper' else 'documents'
            src, = base.glob('profile-*/Workspaces/'+folder+'/'+workspace+'/'+filename)
            dest = out / (kind+'-'+provider) / filename
            dest.parent.mkdir(exist_ok=True)
            shutil.copyfile(src,dest)
            assert src.read_bytes()==dest.read_bytes()
            row['links'][key] = dest.relative_to(out).as_posix()
    assert samples and all(s['cached'] is not None and 0 <= s['cached'] <= s['input'] for s in samples)
    row.update({key:result[key] for key in ('fixture','elapsedMs','steps','compactions','handoffs')})
    row['samples'] = samples
    row['usage'] = {}
    for role in ('main','worker','summary','all'):
        sub = [s for s in samples if role=='all' or s['kind']==role]
        input_, output, hits = [sum(s[f] for s in sub) for f in ('input','output','cached')]
        if role != 'all' and kind != 'long':
            meter = result['meter'][role]
            assert [input_,output,hits] == [meter.get(k,0) for k in ('input','output','cacheReads')]
        row['usage'][role] = dict(calls=len(sub),input=input_,output=output,cached=hits,missed=input_-hits,
                                 total=input_+output,hitPct=round(hits/input_*100,2) if input_ else None)
    assert row['usage']['main']['calls'] == row['steps']
    print(kind,provider,row['usage']['all'],row['elapsedMs'],row.get('packed',''))
    return row


data = {}
for kind in ('packed','compare','long'):
    data[kind] = [measurements(kind,p) for p in ('ds','qw')]
    assert data[kind][0]['fixture']==data[kind][1]['fixture']
assert data['packed'][0]['fixture'] == data['compare'][0]['fixture']
for width in (320,480,900):
    shutil.copyfile(temp/f'workspace-ui/agent-live-{width}.png',out/f'布局示例-{width}.png')
payload = json.dumps(data,ensure_ascii=False,separators=(',',':'))
(out / 'summary.json').write_text(payload, encoding='utf-8')
template=Path(__file__).with_name('agent_report.html').read_text(encoding='utf-8')
(out / '双模型实测.html').write_text(template.replace('__MEASUREMENTS__',payload.replace('<','\\u003c')), encoding='utf-8')
