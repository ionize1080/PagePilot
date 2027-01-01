"""Executable, fictional business examples. Numerical checks are derived from
the fixture, independently of the bridge. tests/guide_examples.py runs both.
"""
from collections import defaultdict
import statistics
from decimal import Decimal, ROUND_HALF_UP

MONTHS=['Jan','Feb','Mar','Apr']
BOOK='workspace_excel_edit workspace_excel_read'
PAPER='workspace_analyze workspace_excel_read'


def scenarios(root):
    for line in (root/'docs/guide-scenarios.txt').read_text('utf8').splitlines():
        if not line or line.startswith('#'):
            continue
        domain,zh,field,groups,measure,real,plan,caveat=line.split('|')
        groups=groups.split()
        data=list(zip(map(int,real.split()),map(int,plan.split()),strict=True))
        if len(data)!=8 or len(set(groups))!=2 or any(min(a,b)<=0 for a,b in data):
            raise ValueError(domain)
        rows=[[MONTHS[i//2],groups[i%2],actual,target] for i,(actual,target) in enumerate(data)]
        yield domain,zh,field,groups,measure,rows,caveat


def rounded(n,d=4):
    return float(Decimal(n).quantize(Decimal(10)**-d, rounding=ROUND_HALF_UP))


def analysis(field,groups,m,rows):
    """Explicitly delineate question, grouping, validation and expected answer."""
    a,b=groups
    cols=['Month',field,m,'Plan']
    actual=[r[2] for r in rows]
    threshold=sorted(actual)[4]
    gap=dict(name='Gap',expression=f'{m}-Plan')
    gap_abs=dict(name='Distance',expression='abs(Gap)')
    ratio=dict(name='Ratio',expression=f'round({m}/Plan,4)')
    eq=lambda col,v:dict(column=col,op='eq',value=v)
    def matrix(goal, keywords, note, group, metrics, calculations=(), filters=(), pivot='', missing='error',data=None):
        data=rows if data is None else data
        request=dict(columns=cols,rows=data,group_by=group,
                     metrics=[dict(column=col,op=op,name=name) for col,op,name in metrics])
        if calculations: request['calculations']=list(calculations)
        if filters: request['filters']=list(filters)
        if pivot: request['pivot_column']=pivot
        if missing!='error': request['missing']=missing
        # Small independent oracle. Keep the ordered category columns exactly
        # as first observed, including empty intersections and zero counts.
        table=defaultdict(lambda:defaultdict(list))
        headings={}
        for row in data:
            r=dict(zip(cols,row,strict=True))
            if any((r[f['column']]!=f['value'] if f['op']=='eq' else r[f['column']]<f['value']) for f in filters):
                continue
            r['Gap']=r[m]-r['Plan'] if r[m] is not None else None
            r['Distance']=abs(r['Gap']) if r['Gap'] is not None else None
            r['Ratio']=rounded(Decimal(r[m])/r['Plan']) if r[m] is not None and r['Plan'] else None
            bucket=tuple(r[k] for k in group)
            cat=r[pivot] if pivot else ''
            headings[cat]=True
            table[bucket][cat].append(r)
        output=[]
        for key, record in table.items():
            values=list(key)
            for cat in headings:
                for col,op,_ in metrics:
                    source=[r[col] for r in record[cat] if r[col] is not None]
                    if op=='count':value=len(source)
                    elif op=='count_distinct':value=len(set(source))
                    elif not source:value=None
                    else:value={'sum':sum,'mean':statistics.mean,'min':min,'max':max}[op](source)
                    values.append(value)
            output.append(values)
        return goal,keywords,note,request,output

    totals=[(m,'sum','Observed'),('Plan','sum','Budget')]
    performance=totals+[('Gap','sum','NetGap')]
    spread=[(m,'min','Low'),(m,'mean','Average'),(m,'max','High')]
    yield matrix('monthly performance against plan','monthly variance,按月预算差异',
                 'Reconcile NetGap with Observed minus Budget in every month. Keep signed amounts in the original unit.',
                 ['Month'],performance,[gap])
    yield matrix(
        'April snapshot by group','month filter,四月筛选','Select April before computing gap. Reconcile the two April rows with the source rather than the four-month total.',
        [field],performance,[gap],[eq('Month','Apr')])
    yield matrix('observed cross tab','pivot_column,cross tab,交叉汇总',
                 'Compare the sum of the two category columns with each month total. The output is a retained static cross-tab.',
                 ['Month'],[(m,'sum','Volume')],pivot=field)
    yield matrix('transpose the monthly cross tab','months across columns,按月横排',
                 'Category order follows first observation. Confirm Jan through Apr are ordered correctly before presenting a time series.',
                 [field],[(m,'sum','Observed')],pivot='Month')
    yield matrix('variance heatmap source','gap matrix,差异矩阵',
                 'Keep negative values visible. A zero gap means the target was met. An empty intersection means no records.',
                 ['Month'],[('Gap','sum','Variance')],[gap],pivot=field)
    yield matrix('plan and actual side by side','multiple metrics,多指标透视',
                 'Compare each pair within the same category. Reconcile observed totals and plan totals independently.',
                 ['Month'],totals,pivot=field)
    yield matrix('variation within each group','minimum maximum,分组极值',
                 'Every group has four monthly values. Verify Low ≤ Average ≤ High. The average uses observations, not days.',
                 [field],spread)
    yield matrix('large observations only','threshold filter,阈值筛选',
                 f'Filter on {m} at or above {threshold} before calculations. Count retained rows and report gaps only for the selected population.',
                 [field],[(m,'count','Kept'),(m,'sum','Volume'),('Gap','sum','GapTotal')],[gap],[dict(column=m,op='ge',value=threshold)])
    yield matrix('coverage by month','distinct group count,覆盖度',
                 f'Compare distinct {field} with the two expected labels. Multiple rows per label increase Entries but not Coverage.',
                 ['Month'],[(field,'count_distinct','Coverage'),(m,'count','Entries'),(m,'sum','Total')])
    yield matrix('duplicate detection','duplicate rows,重复行',
                 'The last row repeats the first in this fixture. Look for counts above one at the composite key grain. Confirm whether repeats are legitimate before removing anything.',
                 [field,'Month'],[(field,'count','Rows'),(m,'sum','Provisional')],data=rows+[rows[0]])
    yield matrix('cancellation in signed totals','absolute variance,绝对偏差',
                 'Absolute deviation is computed per row before summation. A small net gap can conceal opposing deviations.',
                 [field],[('Gap','sum','Net'),('Distance','sum','Absolute')],[gap,gap_abs])
    yield matrix('largest monthly miss','maximum absolute deviation,最大偏差',
                 'Find the worst absolute gap per group, then trace the matching row. Preserve tied months in any narrative.',
                 [field],[('Distance','max','Largest'),('Distance','mean','Typical')],[gap,gap_abs])
    yield matrix('unweighted plan ratio','average ratios,平均达成率',
                 'The mean of row ratios weights each month equally. For an amount-weighted ratio use the two sums and divide after aggregation.',
                 [field],[('Ratio','mean','AverageRatio'),(m,'sum','Observed'),('Plan','sum','Budget')],[ratio])
    yield matrix(f'focus on {a} over time','filter one segment,单组趋势',
                 f'Check that {b} was excluded and four {a} observations remain. Ratios use a four-place decimal fraction.',
                 ['Month'],[('Ratio','mean','PlanRatio'),('Gap','sum','Net')],[ratio,gap],[eq(field,a)])
    yield matrix('missing observed amount','missing skip,缺失处理',
                 'One amount is missing. Check skipped_values and compare valid amounts with total records. Do not silently fill the blank with zero.',
                 [field],[(field,'count','Rows'),(m,'count','Known'),(m,'mean','KnownMean')],missing='skip',
                 data=[rows[0][:2]+[None,rows[0][3]],*rows[1:]])
    yield matrix('whole period reconciliation','control totals,总量勾稽',
                 'Use one total with no grouping. Net gap must equal observed minus budget. Distinct months and groups check the coverage of the input.',
                 [],performance+[('Month','count_distinct','Months'),(field,'count_distinct','Groups')],[gap])
    yield matrix('empty category detection','missing combinations,缺少分组',
                 'One February entry was removed. The matching cell shows zero records and a null amount. Keep it separate from an actual zero measurement.',
                 ['Month'],[(m,'count','Rows'),(m,'sum','Reported')],pivot=field,data=rows[:3]+rows[4:])
    yield matrix('within month range','minimum maximum by period,每月极差',
                 'Recheck each pair against both source groups. Compare the extrema for each month without mixing the associated group identities.',
                 ['Month'],spread)


def formulas(field,groups,m,rows):
    a,b=groups
    x=[r[2] for r in rows]
    y=[r[3] for r in rows]
    n=len(x)
    delta=[i-j for i,j in zip(x,y)]
    yield 'row gaps','variance,差额公式','=C2-D2',delta,'Fill the relative references down. For the last row inspect C9-D9. Retain negative differences.'
    yield 'absolute error','ABS,绝对值','=ABS(C2-D2)',list(map(abs,delta)),'Compute absolute deviations per row. Taking ABS of just the final sum would let opposite signs cancel.'
    yield 'attainment ratio','IF,达成率公式','=IF(D2=0,"",C2/D2)',[i/j for i,j in zip(x,y)],'Format the result as a percentage once. A zero target has an undefined ratio, represented here by empty text.'
    yield 'signed deviation percent','percent change,偏差百分比','=IF(D2=0,"",(C2-D2)/D2)',[i/j for i,j in zip(delta,y)],'Show the signed deviation above or below plan. Confirm the denominator is the baseline rather than the observed figure.'
    yield 'share of all observations','absolute reference,固定引用','=C2/SUM($C$2:$C$9)',[i/sum(x) for i in x],'The absolute range stays fixed as the numerator moves. The fractions should sum to one up to display rounding.'
    yield 'running cumulative amount','running total,累计求和','=SUM($C$2:C2)',[sum(x[:i+1]) for i in range(n)],'Check the source order before filling. Each successive difference must reproduce its original row. The last cell equals the grand total.'
    yield 'group cumulative','SUMIF,分类累计','=SUMIF($B$2:B2,B2,$C$2:C2)',[sum(x[i%2:i+1:2]) for i in range(n)],f'The mixed end references advance while the start remains fixed. Verify the last {a} and {b} amounts separately.'
    yield 'within group share','SUMIF share,组内占比','=C2/SUMIF($B$2:$B$9,B2,$C$2:$C$9)',[v/sum(x[i%2::2]) for i,v in enumerate(x)],f'Both {field} groups should independently sum to 100%. Do not sum shares across both groups as one composition.'
    yield 'rank larger amounts first','RANK,降序排名','=RANK(C2,$C$2:$C$9,0)',[sum(q>v for q in x)+1 for v in x],'Check the largest value receives rank 1. Equal values share a rank and can leave gaps.'
    yield 'previous month same group','previous period,环比增量','=C4-C2',[x[i]-x[i-2] for i in range(2,n)],'Begin at E4. This two-row lag requires exactly two groups in identical order each month. Check for missing pairs before filling.',4
    yield 'midpoint of distribution','median,中位数公式','=MEDIAN(C2:C9)',[statistics.median(x)],'Check the two central entries after sorting a copy of the values. This single statistic is insensitive to row order.'
    yield 'sample dispersion','STDEV,样本标准差','=STDEV(C2:C9)',[statistics.stdev(x)],'Use sample deviation for a sample of observations. At least two numeric observations are required. Keep the original units.'
    yield 'amount weighted ratio','ratio of sums,加权达成率','=SUM(C2:C9)/SUM(D2:D9)',[sum(x)/sum(y)],'Divide total actual by total plan. Compare with the unweighted mean of row ratios only when the distinction is relevant.'
    yield 'co-movement against plan','CORREL,相关系数公式','=CORREL(C2:C9,D2:D9)',[statistics.correlation(x,y)],'Check paired observations and nonzero variation in both columns. Group effects can explain high correlation without a causal relation.'
    yield 'rows exceeding plan','SUMPRODUCT,超目标计数','=SUMPRODUCT(--(C2:C9>D2:D9))',[sum(i>0 for i in delta)],'Use strict greater than. Entries exactly on plan are excluded. Check by counting positive row differences.'
    yield 'conditional amount','SUMIFS,多条件求和',f'=SUMIFS(C2:C9,B2:B9,"{a}",A2:A9,"Apr")',[x[6]],f'The sample has one April record for {a}. If repeated rows are valid the formula includes them all.'
    yield 'mean for one category','AVERAGEIF,条件平均',f'=AVERAGEIF(B2:B9,"{b}",C2:C9)',[statistics.mean(x[1::2])],f'Confirm four numeric observations in {b}. Check for differences in case or trailing spaces in {field}.'
    yield 'first matching target','INDEX MATCH,精确查找',f'=INDEX(D2:D9,MATCH("{b}",B2:B9,0))',[y[1]],f'This returns the first {b} plan in input order. For a specific month use a composite key or a filtered table.'
    yield 'peak label','maximum lookup,峰值月份','=INDEX(A2:A9,MATCH(MAX(C2:C9),C2:C9,0))',[rows[x.index(max(x))][0]],f'Check for ties before citing a single month. Report the associated {field} separately.'

def pivots(field,groups,m,rows):
    """Native aggregations and a numeric cross-check at the same grain."""
    a,b=groups
    data=[r[2] for r in rows]
    plan=[r[3] for r in rows]
    one=dict(field=m,aggregate='sum',name='Observed')
    other=dict(field='Plan',aggregate='sum',name='Budget')
    base=dict(op='pivot',source_sheet='Sheet1',source_range='A1:D9',target_sheet='Summary',name='ByGroup',rows=[field],values=[one])
    yield 'category totals','pivot sum,分类汇总表',base,dict(zip(groups,[sum(data[::2]),sum(data[1::2])])),'Compare the grand total to the original eight amounts. Filtered totals must use the same set of rows.'
    yield 'native two way table','row and column fields,行列字段',dict(base,columns=['Month']),dict(zip(groups,[data[::2],data[1::2]])),'Compare by month name in Jan to Apr order even if the host sorts month strings differently. Row totals should match the one-way summary.'
    yield 'two value fields','multiple metrics,多值字段',dict(base,values=[one,other]),dict(zip(groups,[[sum(data[i::2]),sum(plan[i::2])] for i in (0,1)])),'Check the observed and budget captions. Classic summed values preserve the distinction between actual and planned figures.'
    yield 'native filter','report filter,报表筛选字段',dict(base,rows=['Month'],filters=[dict(field=field,value=b)]),dict(zip(MONTHS,data[1::2])),f'Check that the report filter selects only {b}. Keep {field} outside rows and columns when it is the page field.'
    yield 'share of grand total','percent_total,总计百分比',dict(base,values=[dict(one,show_as='percent_total',number_format='0.0%')]),dict(zip(groups,[sum(data[i::2])/sum(data) for i in (0,1)])),'The cross-check is in fractions before display formatting. Shares sum to one on the unfiltered dataset.'
    yield 'within month percentage','percent_row,行百分比',dict(base,rows=['Month'],columns=[field],values=[dict(one,show_as='percent_row',number_format='0.0%')]),dict(zip(MONTHS,[[v/sum(data[i:i+2]) for v in data[i:i+2]] for i in range(0,8,2)])),f'For each month compare {a}, then {b}, by caption. Each row sums to one, regardless of its total volume.'
    yield 'native extremes','min max,最小最大',dict(base,values=[dict(one,aggregate='min',name='Low'),dict(one,aggregate='max',name='High')]),dict(zip(groups,[[min(data[i::2]),max(data[i::2])] for i in (0,1)])),'Validate both extrema against individual records. A grand maximum cannot be calculated by adding category maxima.'
    yield 'mean and count','average and count,计数与平均',dict(base,values=[dict(one,aggregate='average',name='Avg'),dict(one,aggregate='count_numbers',name='Numbers')]),dict(zip(groups,[[statistics.mean(data[i::2]),4] for i in (0,1)])),'Check numeric count before interpreting the average. If the value field contains text, count and count_numbers may differ.'
    yield 'native variability','pivot stdev,透视标准差',dict(base,values=[dict(one,aggregate='stdev',name='SampleSD'),dict(one,aggregate='stdevp',name='PopulationSD')]),dict(zip(groups,[[statistics.stdev(data[i::2]),statistics.pstdev(data[i::2])] for i in (0,1)])),'The sample and population estimates have different denominators. Confirm at least two observations per category for sample deviation.'
    yield 'ranked groups','pivot sort,透视排序',dict(base,sort_by=[dict(field=field,by='Observed',descending=True)],grand_totals=False),sorted([[groups[i],sum(data[i::2])] for i in (0,1)],key=lambda x:-x[1]),'Read the displayed category order. The overall total was deliberately omitted, so verify it separately from leaf values.'
    yield 'flattened report','repeat_labels,重复标签',dict(base,rows=[field,'Month'],layout='tabular',repeat_labels=True,subtotals='off',grand_totals=False),dict(zip(groups,[data[::2],data[1::2]])),'Check eight detail rows with repeated captions and no subtotal rows before exporting. Compare by month labels in Jan to Apr order.'


def transformations(field,groups,m,rows):
    a,b=groups
    base=dict(op='transform',sheet='Sheet1',range='A1:D9',target_sheet='Selection')
    order=dict(column=m,descending=True)
    src=sorted(rows,key=lambda r:-r[2])
    yield 'top values','sort_by,按金额排序',dict(base,sort_by=[order],select=[field,'Month',m]),[[r[1],r[0],r[2]] for r in src],'Preserve each month and category with its numeric amount. Ties follow the original order.'
    yield 'first row per group','unique_by,按组去重',dict(base,unique_by=[field]),rows[:2],'unique_by keeps the first occurrence before any transform sort. For the most recent month, pre-sort on a chronological key in a separate step.'
    yield 'screen by threshold','filters ge,多条件筛选',dict(base,filters=[dict(column=m,op='ge',value=src[3][2])],sort_by=[order]),[r for r in src if r[2]>=src[3][2]],'Use a numeric threshold and retain values equal to the cutoff. Ties can return more than four rows.'
    yield 'filter and project','select columns,筛选列',dict(base,filters=[dict(column=field,op='eq',value=b)],select=['Month',m]),[[r[0],r[2]] for r in rows[1::2]],f'Filter on {field} before dropping that column. Check that all four rows belong to {b}.'
    yield 'two level sort','multiple sort keys,多列排序',dict(base,sort_by=[dict(column=field),order]),sorted(rows,key=lambda r:(r[1].lower(),-r[2])),'Check ascending category order and descending amount inside each category. Sorting single columns independently breaks the record pairs.'
    yield 'focus months','in filter,多选月份',dict(base,filters=[dict(column='Month',op='in',value=['Jan','Apr'])]),rows[:2]+rows[-2:],'Keep both endpoints and discard intervening months. The result supports an endpoint comparison only.'
    yield 'first and last period for one group','multi filter,组合筛选',dict(base,filters=[dict(column='Month',op='in',value=['Jan','Apr']),dict(column=field,op='eq',value=a)],select=[m,'Plan']),[[rows[i][2],rows[i][3]] for i in [0,6]],'Conditions are combined by intersection. Check that the planned amount still belongs to the same source row.'
    yield 'key order then projection','reorder columns,列顺序',dict(base,select=[m,'Plan','Month',field]),[[r[2],r[3],r[0],r[1]] for r in rows],'Reorder the complete rows for a report table. Check the new column positions before reusing any A1 formula.'


def word_charts(field,groups,m,rows):
    x=[r[2] for r in rows]
    y=[r[3] for r in rows]
    pair=[dict(name=g,values=x[i::2]) for i,g in enumerate(groups)]
    totals=[sum(x[i:i+2]) for i in range(0,8,2)]
    baseline=[sum(y[i:i+2]) for i in range(0,8,2)]
    axis={'title':m,'min':0,'gridlines':True}
    lines=[dict(name=m,values=totals),dict(name='Plan',values=baseline)]
    shares=dict(categories=groups,series=[dict(name=m,values=[sum(x[::2]),sum(x[1::2])])],
                percentage=True,data_labels=True,legend_position='bottom')
    yield 'column','clustered column,簇状柱形图','monthly comparison',dict(categories=MONTHS,series=pair,y_axis=axis),'Compare the two categories within each month on a common zero-based value axis.'
    yield 'line','line chart,折线图','actual and target trend',dict(categories=MONTHS,series=lines,y_axis={'title':m},legend_position='bottom'),'The two lines use identical units. Confirm chronological category order and inspect whether either series crosses the other.'
    yield 'bar','bar chart,条形图','totals by category',dict(categories=groups,series=[dict(name=m,values=[sum(z['values']) for z in pair])],legend_position='none',y_axis=axis),'Keep full category names visible. Compare the category sums against the same period.'
    yield 'stacked_column','stacked columns,堆积柱形图','monthly composition',dict(categories=MONTHS,series=pair,y_axis=axis),'The segments are disjoint components. Verify stack totals by month against '+str(totals)+'.'
    yield 'stacked_bar','stacked bars,堆积条形图','components by month',dict(categories=MONTHS,series=pair,y_axis=axis,legend_position='top'),'Read the month labels directly because horizontal bars can reverse order. Compare each full bar against both group amounts.'
    yield 'doughnut','donut chart,环形图','total split',dict(shares,properties={'group:1':{'DoughnutHoleSize':55}}),'Check the two shares against their joint total. If the installed host lacks the group option, report the styling limitation.'
    yield 'pie','pie chart,饼图','period shares',dict(categories=MONTHS,series=[dict(name=m,values=totals)],data_labels=True,percentage=True),'Use a single positive series. Check the first share against '+str(round(totals[0]/sum(totals)*100,2))+'% before display rounding.'
    yield 'area','area chart,面积图','monthly volume',dict(categories=MONTHS,series=[lines[0]],y_axis=axis),'Use one aggregate area to avoid masking a second series. The plotted values are monthly totals rather than cumulative figures.'
    yield 'scatter','scatter plot,散点图','planned versus observed',dict(categories=y,series=[dict(name=m,values=x)],x_axis={'title':'Plan'},y_axis={'title':m}),'Treat the eight targets as numeric X coordinates. Keep observation pairs intact. Equal X values can legitimately have different Y values.'
    yield 'combo','dual axis,双轴组合图','volume and plan ratio',dict(categories=MONTHS,series=[lines[0],dict(name='Actual / plan',values=[round(n/d,6) for n,d in zip(totals,baseline)])],y_axis=axis,secondary_y_axis={'title':'Ratio','number_format':'0%','min':0}),'Keep the rate last. Verify the secondary line by dividing each period total by its matched plan. Never compare the heights of the two axes as raw values.'


def display(v):
    if isinstance(v,float):
        return round(v,6)
    if isinstance(v,list):
        return [display(x) for x in v]
    if isinstance(v,dict):
        return {k:display(x) for k,x in v.items()}
    return v


def generate(add, tools, root, compact):
    for domain,zh,field,groups,m,rows,caveat in scenarios(root):
        cols=['Month',field,m,'Plan']
        def example(title,aliases,names,short,request,check):
            # Machine-readable action between fixed delimiters for replay by
            # the independent QA harness. No example runs during search.
            detail='Fictional example '+compact(request)+' Expected check — '+check+' '+caveat
            add('case',f'{domain} / {title},{zh},{aliases}',names,short,detail)
        for task,keywords,note,request,expected in analysis(field,groups,m,rows):
            example('offline '+task,keywords,PAPER,
                    f'Analyze {m} for {domain.lower()} with '+', '.join(x['name'] for x in request['metrics'])+'. '+note,
                    request,'result_preview ≈ '+compact(display(expected))+'. Verify included rows against the source. Use the saved worksheet for any omitted groups.')
        source=dict(op='write_range',sheet='Sheet1',cell='A1',values=[cols]+rows)
        def book(actions):
            return {'file_id':'','actions':[source]+actions}
        for task,keywords,expr,values,note,*first in formulas(field,groups,m,rows):
            start=first[0] if first else 2
            dest=f'E{start}:E{start+len(values)-1}'
            actions=[dict(op='formula',sheet='Sheet1',range=dest,formula=expr),
                     dict(op='verify',sheet='Sheet1',range=dest)]
            example('Excel '+task,keywords,BOOK,
                    f'With {m} in C and Plan in D, fill {dest} from {expr}. '+note,book(actions),
                    f'Read Sheet1!{dest} in row order. Expected values ≈ {compact(display(values))}. Compare formulas before rounding display values.')
        for task,keywords,op,expected,note in pivots(field,groups,m,rows):
            example('PivotTable '+task,keywords,BOOK+' workspace_excel_info',
                    f'Build a native {domain.lower()} pivot over sheet columns {", ".join(cols)}. '+note,
                    book([op]),'On Summary inspect ByGroup, its occupied range, field captions and relevant values ≈ '+compact(display(expected))+'.')
        for task,keywords,op,expected,note in transformations(field,groups,m,rows):
            example('transform '+task,keywords,BOOK,
                    f'Transform {domain.lower()} with columns {", ".join(cols)}. '+note,
                    book([op]),'Check the header order on Selection and compare data rows to '+compact(expected)+'.')
        for kind,keywords,task,params,note in word_charts(field,groups,m,rows):
            payload={'type':kind,'title':domain+' — '+task,**params}
            example(f'Word {kind} {task}',keywords,'pagepilot_object_create pagepilot_objects',
                    f'Use type={kind} for {domain.lower()}. '+note,
                    dict(kind='chart',parameters=payload),
                    f'Supply the bound document.path and an inspected start=end scope. Reinspect {len(params["series"])} series over {len(params["categories"])} categories. Verify each name and data pair before inserting a caption.')
