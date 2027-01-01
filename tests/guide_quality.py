"""Reproducible bilingual ranking, scoped ID round trips and latency via stdio."""
import argparse
from collections import Counter
import json
from pathlib import Path
import re
import runpy
import statistics
import subprocess
import time

ROOT=Path(__file__).resolve().parents[1]
tools=sorted(runpy.run_path(str(ROOT/'scripts/Build-Guide.py'))['catalog']())

# Fixed regression probes for article contents, separate from tool ranking.
# Require the spelling of fields, safety guardrails and example values in the
# same article, accessible with a single reference from the first page.
DETAIL={
    '设置系列颜色':('chart_format','fill_color','line_color'),
    '数据标签保留两位小数':('data_labels','label_format','0.00'),
    '设置纵轴上下限':('y_axis','min','max','major_unit'),
    'legend position bottom':('legend_position','bottom'),
    'series_set':('index','categories','values','series_set'),
    '堆积条形图':('stacked_bar','series','categories'),
    '绘制双轴柱折组合图':('combo','secondary_y_axis'),
    'ChartStyle':('ChartStyle','chart_format','chart_properties'),
    'Word chart MinimumScale':('MinimumScale','scope.chart_properties'),
    'Excel combo chart secondary axis':('type=combo','secondary line'),
    '透视图关联':('pivot_chart','pivot_name','PivotLayout'),
    'pivot_chart field_buttons':('chart_edit','field_buttons','false'),
    'Excel 数据透视表按列汇总占比':('show_as','percent_column'),
    'Pivot table running total':('running_total','base_field'),
    'Excel formula SUMIFS':('=SUMIFS','criteria','formula'),
    '根据工作表条件格式标红':('cannot','number_format','autofit'),
    '统计不同地区的去重数':('count_distinct','group_by'),
    '导入后查找':('lookup','left_key','duplicates','if_not_found'),
    'Word 悬挂两字符固定行距':('left_indent','-2ch','exact 20pt'),
    '单元格公式=SUM(ABOVE)':('=SUM(ABOVE)','empty cell'),
    'AVERAGE(B2:C5)':('=AVERAGE(B2:C5)','formulas'),
    'insert paragraphs':('target_paragraph_index','position','256'),
    'merge_documents':('source_filenames','target_filename','closed'),
    '工作区大文件':('bounded','window','revision'),
    'workspace index':('include_documents','500','Workspaces/.search'),
    'OCR识别后复核':('uncertain_lines','review_region'),
    'PDF_LOCKED':('local key','Never request','password'),
    'WORD_CHANGED':('revision','confirmed rejection'),
    'WORD_OBJECT_INVALID':('chart_schema','chart_format'),
    'PP_UNCONFIRMED':('Stop further writes','Never resubmit'),
}


def queries(filename):
    for line in filename.read_text('utf8').splitlines():
        if not line or line.startswith('#'):
            continue
        expected,en,zh=line.split('|')
        assert set(expected.split())<=set(tools)
        yield 'en',expected.split(),en
        yield 'zh',expected.split(),zh


def pct(times):
    return {k:round(v,4) for k,v in zip(('median_ms','p95_ms','max_ms'),
            (statistics.median(times),sorted(times)[int(0.95*len(times))],max(times)))}


class Search:
    def __init__(self, binary, index):
        self.proc=subprocess.Popen([binary,'--guide-serve',index],stdin=-1,stdout=-1)
    def __enter__(self):
        return self
    def __exit__(self,*args):
        self.proc.stdin.close()
        self.proc.wait(timeout=5)
        assert not self.proc.returncode
    def __call__(self,text,offset=0,limit=3,scope=tools):
        start=time.perf_counter()
        self.proc.stdin.write(json.dumps(dict(query=text,available=scope,limit=limit,offset=offset),ensure_ascii=False,separators=(',',':')).encode()+b'\n')
        self.proc.stdin.flush()
        result=json.loads(self.proc.stdout.readline())['result']
        return result,(time.perf_counter()-start)*1000


def test(args):
    report={'queries':[]}
    cold=[]
    for i in range(7):
        start=time.perf_counter()
        with Search(args.binary,args.index) as proc:
            proc('图表')
            cold.append((time.perf_counter()-start)*1000)
    report['cold_process']=pct(cold)
    with Search(args.binary,args.index) as proc:
        seen=set()
        first=[]
        hot=[]
        for language,expected,q in queries(args.queries):
            assert q not in seen
            seen.add(q)
            hit,t=proc(q)
            first.append(t)
            again,t=proc(q)
            hot.append(t)
            assert again==hit
            topics=[i['topic'] for i in hit['items']]
            primary=[i['tools'][0] for i in hit['items']]
            rank=next((j+1 for j,tool in enumerate(primary) if tool in expected),0)
            report['queries'].append(dict(language=language,query=q,expected=expected,rank=rank,primary=primary,topics=topics))
            if rank!=1 and args.show:
                print(language,'-',q,'→',topics[:2],rank)
        report['distinct']=pct(first)
        report['repeat']=pct(hot)
        for lang in ('en','zh','both'):
            results=[row['rank'] for row in report['queries'] if lang in (row['language'],'both')]
            report[lang]=dict(n=len(results),top1=results.count(1),top3=sum(bool(x) for x in results),
                              mrr3=round(statistics.mean(1/x if x else 0 for x in results),4))
        if not args.baseline:
            raw=runpy.run_path(str(ROOT/'scripts/Build-Guide.py'))['articles']()
            assert args.index.read_bytes().startswith(b'PPGUID02')
            report['corpus_bytes']=sum(len(line) for _,line in raw)
            assert 4800000<=report['corpus_bytes']<=5550000,report['corpus_bytes']
            report['index_bytes']=args.index.stat().st_size
            report['sections']=dict(Counter(t for t,_ in raw))
            for name in tools:
                top=proc(name)[0]['items'][0]
                assert top['topic']==name and top['tools'][0]==name,(name,top)
            report['exact_tools']=len(tools)
            codes=[line.decode().split('|')[0].split(',')[0] for cls,line in raw if cls=='error' and re.match(rb'[A-Z]+_',line)]
            for code in codes:
                topic=proc('[PP_NO_COMMIT] '+code if code.startswith('WORD_') else code)[0]['items'][0]['topic']
                assert topic==code,(code,topic)
            report['exact_codes']=len(codes)
            detail_ranks={}
            for phrase,words in DETAIL.items():
                for rank,row in enumerate(proc(phrase)[0]['items'],1):
                    body=proc(row['ref'])[0]['items'][0]['text']
                    if all(w in body for w in words):
                        detail_ranks[phrase]=rank
                        break
                else:
                    raise AssertionError((phrase,words))
            report['detail_ranks']=dict(Counter(detail_ranks.values()))
            assert proc('qvxfemnobrand')[0]['total']==0
            assert proc('@ffffno')[0]['total']==0
            refs=set()
            times=[]
            # Match by full article title independently from question tests.
            for cls,line in raw:
                labels,names,content=line.decode().strip().split('|')
                title=labels.split(',')[0]
                hit,_=proc(title,limit=1)
                row=hit['items'][0]
                assert row['topic']==title,(title,row)
                address=row['ref']
                assert address not in refs
                refs.add(address)
                detail,t=proc(address)
                times.append(t)
                assert detail['total']==1 and detail['next'] is None
                entry=detail['items'][0]
                short,extra,_=content.split('\t')
                assert entry['text']==' '.join((short,extra)).strip() and entry['tools']==names.split()
                if len(refs)%23==0 or cls=='error':
                    hidden,_=proc(address,scope=[tool for tool in tools if tool!=names.split()[0]])
                    assert hidden['total']==0 and not hidden['related']
            report['addresses']=len(refs)
            report['direct']=pct(times)
            pages=[]
            for q in ['Excel','Word','chart','formula','pivot','table']:
                full,_=proc(q)
                assert full['total']>10
                ids=set()
                at=0
                while at is not None:
                    reply,t=proc(q,offset=at,limit=5)
                    assert reply['offset']==at and reply['related']==full['related']
                    pages.append(t)
                    for article in reply['items']:
                        assert article['ref'] not in ids
                        ids.add(article['ref'])
                    at=reply['next']
                assert len(ids)==full['total']
            report['page_count']=len(pages)
            report['pages']=pct(pages)
    print(json.dumps({k:v for k,v in report.items() if k!='queries'},ensure_ascii=False))
    if args.out:
        args.out.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n','utf8')
    if not args.baseline:
        for lang in ('en','zh'):
            total=report[lang]['n']
            assert report[lang]['top1']/total>=.85 and report[lang]['top3']/total>=.95,report[lang]


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--binary',type=Path,default=ROOT/'dist/native/pagepilot-core.exe')
    p.add_argument('--index',type=Path,default=ROOT/'dist/native/guide.ppi')
    p.add_argument('--queries',type=Path,default=ROOT/'tests/guide_queries.txt')
    p.add_argument('--out',type=Path)
    p.add_argument('--baseline','--queries-only',action='store_true',help='Measure questions only, including with an older guide binary.')
    p.add_argument('--show',action='store_true')
    test(p.parse_args())
