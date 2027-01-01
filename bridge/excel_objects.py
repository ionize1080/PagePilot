"""Declarative editing for local Excel PivotTables, PivotCharts and charts."""
import json
import math
from pathlib import Path
import re

PROPS = {k: v.split() for k, v in json.loads(Path(__file__).with_name('office_properties.json').read_text('utf-8')).items()}
PIVOT = ('pivot', 'field', 'item', 'metric', 'cache')
TYPES = dict(column=51, stacked_column=52, percent_column=53, bar=57, stacked_bar=58, percent_bar=59,
             line=4, line_markers=65, stacked_line=63, percent_line=64, pie=5, doughnut=-4120, area=1,
             stacked_area=76, percent_area=77, radar=-4151, radar_markers=81, radar_filled=82,
             scatter=-4169, scatter_lines=74, scatter_smooth=72, bubble=15, combo=51)
CALC = dict(normal=-4143, difference=2, percent_of=3, percent_difference=4, running_total=5,
            percent_row=6, percent_column=7, percent_total=8, index=9, percent_parent_row=10,
            percent_parent_column=11, percent_parent=12, percent_running_total=13, rank_asc=14, rank_desc=15)
LEGENDS = dict(top=-4160, bottom=-4107, right=-4152, left=-4131, corner=2, none=0)
AXES = {'x_axis': (1,1), 'y_axis': (2,1), 'secondary_x_axis': (1,2), 'secondary_y_axis': (2,2)}


def schema(section):
    if section not in ('pivot', 'chart'):
        raise ValueError('properties 须为 pivot 或 chart。')
    if section == 'pivot':
        return dict(properties={k: PROPS[k] for k in PIVOT}, calculations=CALC,
                    selectors='pivot, cache, field:Region, metric:1, item:Region:East. Example properties={"pivot":{"RowGrand":false}}.')
    return dict(properties={k:v for k,v in PROPS.items() if k not in PIVOT}, types=TYPES, legends=LEGENDS,
                selectors='chart, box, area, plot, title, legend, data_table, group:1, x_axis, y_axis, secondary_y_axis, x_axis.title, y_axis.major, y_axis.minor, series:1, point:1:2, labels:1, label:1:2, trendline:1:1, bars:1. Font, line and fill keys attach to supported targets. Example properties={"group:1":{"GapWidth":80},"series:1":{"Format.Fill.ForeColor.RGB":"#007ACC"}}. Native numeric enums. 1-based. Requires applicable Excel version and chart type. PivotCharts exclude scatter, bubble and combo.')


def keys(item, allowed):
    bad=set(item)-set(allowed.split())
    if bad:
        raise ValueError('不支持的参数 '+', '.join(sorted(bad)))


def scalar(value):
    if isinstance(value, str) and len(value)<=512 and not re.search(r'[\x00-\x08\x0b-\x1f]',value) and not value.lstrip().startswith('='):
        return value
    if type(value) in (bool, int, float) and abs(value)<=1e100 and math.isfinite(value):
        return value
    raise ValueError('属性仅接受有限数字、布尔值或短文本。')


def number(value):
    if not re.fullmatch('[1-9][0-9]{0,5}',value):
        raise ValueError('对象索引从 1 开始。')
    return int(value)


def resolve(obj, key, pivot):
    kind,*args=key.split(':')
    if pivot:
        if key=='pivot': return obj, 'pivot'
        if key=='cache': return obj.PivotCache(), 'cache'
        if kind=='field' and len(args)==1: return obj.PivotFields(args[0]),kind
        if kind=='metric' and len(args)==1: return obj.DataFields(number(args[0])),kind
        if kind=='item' and len(args)==2: return obj.PivotFields(args[0]).PivotItems(args[1]),kind
        raise ValueError('无效透视表目标 '+key)
    if key=='chart': return obj,kind
    if key=='box': return obj.Parent,kind
    if key in ('area','plot','title','legend','data_table'):
        return getattr(obj,dict(area='ChartArea',plot='PlotArea',title='ChartTitle',legend='Legend',data_table='DataTable')[key]),kind
    if kind=='group' and len(args)==1: return obj.ChartGroups(number(args[0])),kind
    axis,_,part=key.partition('.')
    if axis in AXES:
        a=obj.Axes(*AXES[axis])
        if not part:return a,'axis'
        if part=='title':return a.AxisTitle,'title'
        if part=='major':return a.MajorGridlines,'line'
        if part=='minor':return a.MinorGridlines,'line'
    if kind in ('series','labels','point','label','trendline','bars') and args:
        s=obj.SeriesCollection(number(args[0]))
        if len(args)==1:
            if kind=='series':return s,kind
            if kind=='labels':return s.DataLabels(),kind
            if kind=='bars':return s.ErrorBars,kind
        elif len(args)==2:
            i=number(args[1])
            if kind=='point':return s.Points(i),kind
            if kind=='label':return s.Points(i).DataLabel,kind
            if kind=='trendline':return s.Trendlines(i),kind
    raise ValueError('无效图表目标 '+key)


def properties(obj, groups, pivot=False):
    if not isinstance(groups,dict) or len(groups)>128:
        raise ValueError('properties 须为目标到属性列表的映射。')
    results={}
    for selector, patch in groups.items():
        if not isinstance(patch,dict) or not patch:
            raise ValueError('属性组不能为空。')
        target,kind=resolve(obj,selector,pivot)
        allowed=set(PROPS[kind])
        if not pivot and kind!='box':
            for trait in ('line','font','fill'):
                allowed.update(PROPS[trait])
            if kind=='axis':
                allowed.update('TickLabels.'+p for p in PROPS['font'])
        read={}
        results[selector]=read
        for name,value in patch.items():
            if name not in allowed:
                raise ValueError('属性不可写 '+selector+'.'+name)
            scalar(value)
            if (name.endswith('.RGB') or name.endswith('Color')) and isinstance(value,str) and re.fullmatch('#[a-fA-F0-9]{6}',value):
                value=int.from_bytes(bytes.fromhex(value[1:]),'little')
            path=name.split('.')
            node=target
            try:
                for step in path[:-1]:node=getattr(node,step)
                setattr(node,path[-1],value)
                actual=getattr(node,path[-1])
                if name in ('TableStyle2','CurrentPage') and hasattr(actual,'Name'):
                    actual=actual.Name
                if not isinstance(actual,(int,float,bool,str)):
                    raise ValueError('属性无法验证')
                read[name]=actual
            except Exception as exc:
                raise ValueError('当前对象或 Excel 版本不支持 '+selector+'.'+name+' 的指定值') from exc
    return results


def configure_pivot(pivot, item):
    if 'layout' in item:
        pivot.RowAxisLayout({'compact':0,'tabular':1,'outline':2}[item['layout']])
    if 'subtotals' in item:
        flags={'off':(False,)*12,'automatic':(True,)+(False,)*11}[item['subtotals']]
        for collection in (pivot.RowFields,pivot.ColumnFields):
            for i in range(1,collection.Count+1):
                field=collection.Item(i)
                if field.Name!=pivot.DataPivotField.Name: field.Subtotals=flags
    if 'repeat_labels' in item:pivot.RepeatAllLabels(2 if item['repeat_labels'] else 1)
    if 'grand_totals' in item:
        pivot.RowGrand=pivot.ColumnGrand=bool(item['grand_totals'])
    if 'style' in item:pivot.TableStyle2=scalar(item['style'])
    for field in item.get('filters',[]):
        keys(field,'field value values')
        f=pivot.PivotFields(field['field'])
        if f.Orientation!=3:raise ValueError('筛选字段须位于报表筛选区。')
        if 'value' in field and 'values' in field:raise ValueError('请指定单选或多选。')
        if 'values' in field:
            wanted={str(x) for x in field['values']}
            if not wanted or f.PivotItems().Count>2000:raise ValueError('请缩小筛选范围。')
            f.ClearAllFilters()
            f.EnableMultiplePageItems=True
            entries={str(p.Name):p for p in f.PivotItems()}
            if not wanted<=set(entries):raise ValueError('筛选项不存在。')
            for name,p in entries.items():
                if name not in wanted:p.Visible=False
        elif 'value' in field:
            f.ClearAllFilters()
            f.EnableMultiplePageItems=False
            f.CurrentPage=str(scalar(field['value']))
            if str(f.CurrentPage)!=str(field['value']):raise ValueError('未能核实筛选项。')
    for sort in item.get('sort_by',[]):
        keys(sort,'field by descending')
        pivot.PivotFields(sort['field']).AutoSort(2 if sort.get('descending') else 1,sort.get('by',sort['field']))
    for index,metric in enumerate(item.get('values',[]),1):
        keys(metric,'field aggregate name number_format show_as base_field base_item')
        if 'show_as' in metric:
            data=pivot.DataFields(index)
            data.Calculation=CALC[metric['show_as']]
            if 'base_field' in metric:data.BaseField=scalar(metric['base_field'])
            if 'base_item' in metric:data.BaseItem=scalar(metric['base_item'])
            if 'number_format' in metric:data.NumberFormat=scalar(metric['number_format'])
    actual=properties(pivot,item.get('properties',{}),True)
    return dict(op=item['op'],name=pivot.Name,sheet=pivot.Parent.Name,range=pivot.TableRange2.Address.replace('$',''),
                native=True,pivot_version=4,properties=actual,style=getattr(pivot.TableStyle2,'Name',''),
                row_grand=bool(pivot.RowGrand),column_grand=bool(pivot.ColumnGrand),
                metrics=[dict(name=f.Name,aggregate=f.Function,calculation=f.Calculation,number_format=f.NumberFormat) for f in pivot.DataFields])


def chart(book,item,worksheet,target_sheet,bounds):
    op=item['op']
    keys(item,'op sheet name type title chart_style legend_position field_buttons properties '+
         {'chart':'range target_sheet','pivot_chart':'pivot_name target_sheet','chart_edit':''}[op])
    source=worksheet(book,item['sheet'])
    if op=='chart_edit':
        box=source.ChartObjects(item['name'])
        target=source
    else:
        target=target_sheet(book,item.get('target_sheet',item['sheet']))
        if op=='pivot_chart':
            pivot=source.PivotTables(item['pivot_name'])
            data=pivot.TableRange1
        else:
            bounds(item['range'])
            data=source.Range(item['range'])
        box=target.ChartObjects().Add(320,20,600,340)
        if 'name' in item:
            name=scalar(item['name'])
            if not isinstance(name,str) or not name.strip() or any(s.Name.casefold()==name.casefold() for s in target.Shapes):
                raise ValueError('图表名称无效或已被占用。')
            box.Name=name
        box.Chart.SetSourceData(data)
    ch=box.Chart
    bound=ch.PivotLayout
    if op=='pivot_chart' and (bound is None or bound.PivotTable.Name!=pivot.Name or bound.PivotTable.Parent.Name!=source.Name):
        raise ValueError('未能建立原生透视图关联。')
    if 'type' in item or op!='chart_edit':
        kind=item.get('type','column')
        if bound is not None and (kind.startswith('scatter') or kind in ('combo','bubble')):
            raise ValueError('该类型不能用于透视图。')
        ch.ChartType=TYPES[kind]
        if kind=='combo':
            n=ch.SeriesCollection().Count
            if n<2:raise ValueError('组合图需要两组数据。')
            line=ch.SeriesCollection(n)
            line.ChartType=4
            line.AxisGroup=2
    if 'chart_style' in item:ch.ChartStyle=item['chart_style']
    if 'title' in item or op!='chart_edit':
        title=scalar(item.get('title','分析图表'))
        ch.HasTitle=bool(title)
        if title:ch.ChartTitle.Text=title
    if 'legend_position' in item:
        pos=LEGENDS[item['legend_position']]
        ch.HasLegend=bool(pos)
        if pos:ch.Legend.Position=pos
    if 'field_buttons' in item:
        if bound is None or type(item['field_buttons']) is not bool:raise ValueError('透视图字段按钮参数无效。')
        ch.ShowAllFieldButtons=item['field_buttons']
    actual=properties(ch,item.get('properties',{}))
    result=dict(op=op,completed=True,name=box.Name,sheet=target.Name,native=True,chart_type=ch.ChartType,
                title=ch.ChartTitle.Text if ch.HasTitle else '',series_count=ch.SeriesCollection().Count,properties=actual)
    if bound is not None:
        result.update(pivot_name=bound.PivotTable.Name,pivot_sheet=bound.PivotTable.Parent.Name,field_buttons=bool(ch.ShowAllFieldButtons))
    return result
