"""Offline correctness, scope and latency checks for both Rust index protocols."""
import json
import os
from pathlib import Path
import random
import runpy
import statistics
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
runtime = ROOT / 'dist'
core = runtime / 'native/pagepilot-core.exe'
guide = runpy.run_path(str(ROOT / 'scripts/Build-Guide.py'))
raw = guide['corpus']()
tools = sorted({name for line in raw.decode().splitlines() for name in line.split('|')[1].split()})


def timed(fn):
    start = time.perf_counter()
    result = fn()
    return result, (time.perf_counter()-start)*1000


def request(proc, **args):
    proc.stdin.write(json.dumps(args, ensure_ascii=False).encode('utf8')+b'\n')
    proc.stdin.flush()
    reply = json.loads(proc.stdout.readline())
    assert reply.get('ok'), reply
    return reply['result']


def stats(name, values):
    print(name, 'ms p50 %.3f p95 %.3f max %.3f' %
          (statistics.median(values), sorted(values)[int(len(values)*.95)], max(values)))


def search_index(where, data, big=False):
    index, build = timed(lambda: guide['compile_index'](runtime, data))
    where.write_bytes(index)
    print('docs', len(data.splitlines()), 'source', len(data), 'index', len(index), 'build ms', round(build))
    if not big:
        assert index == (runtime/'native/guide.ppi').read_bytes()
    started = time.perf_counter()
    with subprocess.Popen([core, '--guide-serve', where], stdin=-1, stdout=-1) as p:
        def search(q, start=0, size=3, available=tools):
            return request(p, query=q, offset=start, limit=size, available=available)
        first = search('图表')
        print('cold process + first page ms', round((time.perf_counter()-started)*1000, 2))
        assert first['items'][0]['topic']=='图表' and first['next']==3, first['items']
        assert not search('图表',available=['workspace_list'])['items']
        assert not search('qxvkjunknownterm')['items']
        assert search('PDF_LOCKED')['items'][0]['topic']=='加密'
        assert search('merge_documents')['items'][0]['topic']=='merge_documents'
        assert search('series_set')['items'][0]['topic']=='图表数据'
        assert search('图表',first['total'])['items']==[]
        if big:
            cold, hot, pages = [], [], []
            for i in range(150):
                q='needle'+str(i*199)
                item, t=timed(lambda:search(q))
                assert item['items'][0]['topic']==q
                cold.append(t)
                hot.append(timed(lambda:search(q))[1])
            for i in range(120):
                page,t=timed(lambda:search('图表',i*100,5))
                assert len(page['items'])==5 and page['next']==i*100+5
                pages.append(t)
            stats('uncached',cold)
            stats('cached',hot)
            stats('deep page',pages)
        else:
            for query,tool in [('图表','pagepilot_object_create'),('合编','merge_documents'),('扫描','agent_batch'),
                               ('坐标轴','pagepilot_object_edit'),('插入段落','word_live_insert_paragraphs')]:
                assert search(query)['items'][0]['tools'][0]==tool, query
            all_items=[]
            page=first
            while True:
                all_items.extend(row['topic'] for row in page['items'])
                if page['next'] is None:
                    break
                page=search('图表',page['next'])
                assert page['related']==first['related']
            assert len(set(all_items))==len(all_items)==first['total']
        p.stdin.close()
        assert p.wait(timeout=4)==0
    where.write_bytes(index[:-5])
    assert subprocess.run([core,'--guide-serve',where], input=b'',stderr=-1).returncode!=0


def workspace(path):
    rng=random.Random(506)
    lines=[f'line{i} {"".join(rng.choices("abcdeght ",k=64))} 中国' for i in range(80000)]
    for i in [0, 412, 8352, 75111, 79999]:
        lines[i]+=' 检索目标 ＡbΣ apple Apples'
    path.write_text('\n'.join(lines),encoding='utf8',newline='\n')
    with subprocess.Popen([core,'--serve'],stdin=-1,stdout=-1) as p:
        rec=dict(path=str(path),file_id='F1',revision='v1',name='fixture.txt')
        def grep(q,**kw):
            return request(p,op='grep_files',args=dict(files=[rec],query=q,context_lines=2,max_per_file=10,
                workspace_id='W1',**kw))
        first,cold=timed(lambda:grep('检索目标'))
        assert [h['unit'] for h in first['hits']]==[1,413,8353,75112,80000]
        assert first['hits'][2]['before'][0].startswith('line 8351: ') and not first['hits'][-1]['after']
        print('workspace bytes',path.stat().st_size,'cold ms',round(cold,2))
        stats('warm grep',[timed(lambda:grep('检索目标'))[1] for _ in range(80)])
        assert not grep('APPLE',case_sensitive=True)['hits']
        assert len(grep('apple',whole_word=True)['hits'])==5
        assert not grep('appl',whole_word=True)['hits']
        for _ in range(90):
            start=rng.randint(1,79998)
            q=rng.choice(['中国','检索目标','de','aBc','ghea','x',' '])
            actual=request(p,op='search_text',args=dict(**rec,workspace_id='W1',query=q,start=start,limit=7,scan_units=300))
            ids=[i+1 for i in range(start-1,min(start+299,len(lines))) if q.lower() in lines[i].lower()][:7]
            end=ids[-1] if len(ids)==7 else min(len(lines),start+299)
            assert [h['unit'] for h in actual['hits']]==ids
            assert actual['next_start']==(end+1 if end<len(lines) else None)
        old=path.stat()
        path.write_bytes(path.read_bytes().replace(b'apple',b'grape'))
        os.utime(path,ns=(old.st_atime_ns,old.st_mtime_ns))
        assert not grep('apple',whole_word=True)['hits']
        assert len(grep('grape',whole_word=True)['hits'])==5
        rec['revision']='v2'
        path.write_text('first\n'+'A'*4096+'changed 新值\nlast',encoding='utf-16')
        assert not grep('检索目标')['hits']
        assert grep('新值')['hits'][0]['unit']==3
        assert request(p,op='search_text',args=dict(**rec,workspace_id='W2',query='changed'))['hits'][0]['location']=='line 2'
        p.stdin.close()
        assert p.wait(timeout=4)==0


with tempfile.TemporaryDirectory() as folder:
    root=Path(folder)
    search_index(root/'guide.ppi',raw)
    large=raw+b''.join((f'needle{i},图表|pagepilot_object_create|'
        f'Dataset {i} in partition {i%137}. Identify the requested series and values before insertion. '
        f'Inspect the result and check all labels, colors and numeric axes. Reference sample record {i}.\n'
        ).encode('utf8') for i in range(50000))
    search_index(root/'large.ppi',large,True)
    workspace(root/'work.txt')
    print('PASS scoped search, exact snippets, changed revision, ranking, pagination, truncated index')
