"""Addressable, allowlist-derived Word object and Office chart reference."""
import json
import re

# Selector, property group, applicability, permitted formatting families.
CHART = [
    ('chart','chart','Inspect type and grouping first. 3-D settings need an existing compatible 3-D chart.', ''),
    ('title','title','Enable the chart title before addressing it. Check for clipping or an overlapping plot when the title is long.', 'font line fill'),
    ('legend','legend','Enable the legend and check the plotted series order. Manual positioning can override a preset position.', 'font line fill'),
    ('area','area','This is the outer chart area. Keep its background distinct from the plot rectangle.', 'font line fill'),
    ('plot','plot','Inspect the plot rectangle after axes, labels and legend are in place. Its inside dimensions exclude axis labels.', 'line fill'),
    ('data_table','data_table','Requires a chart type with a visible data table. This target does not change underlying worksheet cells.', 'font line fill'),
    ('group:1','group','Select the existing chart group by index. Bar spacing, doughnut holes and bubble options have different type requirements.', ''),
    ('series:1','series','Identify the series by name and one-based order. An edit here can affect every observation in the series.', 'line fill'),
    ('point:1:2','point','Select the second data point in the first series. Verify its category after any sort or source update.', 'line fill'),
    ('labels:1','labels','Enable data labels on series 1. Check several values, especially zero or negative labels and long category names.', 'font line fill'),
    ('label:1:2','label','Enable the label at the second point of the first series. Confirm the change stays local to that point.', 'font line fill'),
    ('bars:1','bars','Requires existing error bars on series 1. Confirm direction and whether their magnitude represents error or variability.', 'line'),
    ('trendline:1:1','trendline','Requires the first existing trendline on series 1. Check the fitted series. Styling does not validate a model.', 'line'),
    ('box','box','Use the named Excel chart on its actual target sheet. Compare placement with neighboring cells after resizing.', ''),
]
AXES = {
    'x_axis':'primary horizontal/category',
    'y_axis':'primary value',
    'secondary_x_axis':'secondary horizontal/category',
    'secondary_y_axis':'secondary value',
}
for axis, role in AXES.items():
    check = f'Check that the {role} axis exists on this chart. '
    CHART.extend([
        (axis,'axis',check+'Check scale and tick label units separately. Pie and doughnut have no axes.', 'line'),
        (axis+'.title','title',check+'Enable its title first. Check units against the associated series.', 'font line fill'),
        (axis+'.major','line',check+'Enable major gridlines before formatting them. Keep minor lines visually distinct.', ''),
        (axis+'.minor','line',check+'Enable minor gridlines first. Check subdivisions against the major interval.', ''),
    ])
PIVOT = [
    ('pivot','pivot','Check the current filter state, row and column totals and layout. Table-wide display changes can affect printed reports.'),
    ('cache','cache','Check which PivotTables share this cache. Refresh can affect more than the visible report. Preserve local source provenance.'),
    ('field:Region','field','Substitute a real field name in the correct orientation. Check subtotals and filter state after a layout change.'),
    ('metric:1','metric','Match the first value field to its actual caption and source. A calculation changes the meaning of the displayed values.'),
    ('item:Region:East','item','Match both field and item captions. Preserve at least one visible item and recheck totals after filtering.'),
]
# Examples are sparse suggestions only for properties with known scalar shape.
VALUES = {
    'MinimumScale':0,'MaximumScale':100,'MajorUnit':20,'MinorUnit':5,'GapWidth':80,'Overlap':0,
    'DoughnutHoleSize':55,'FirstSliceAngle':45,'ChartStyle':2,'MarkerSize':7,'Text':'Net units',
    'Font.Name':'Calibri','Font.Size':11,'Font.Color':'#225577','Font.Bold':True,
    'Format.Line.Weight':1.5,'Format.Line.ForeColor.RGB':'#175273','Format.Line.Transparency':0.15,
    'Format.Fill.ForeColor.RGB':'#147567','Format.Fill.Transparency':0.25,
    'TickLabels.NumberFormat':'0.0%','NumberFormat':'#,##0.00','TickLabels.Orientation':45,
    'ColumnGrand':True,'RowGrand':True,'ShowTableStyleRowStripes':True,'GrandTotalName':'All regions',
    'TableStyle2':'PivotStyleMedium2','ShowAllItems':True,'CurrentPage':'East','RepeatLabels':True,
    'NumberFormatLinked':False,'HasLegend':True,'HasMajorGridlines':True,'HasTitle':True,
    'ShowValue':True,'ShowCategoryName':True,'ShowSeriesName':True,'ShowPercentage':True,
    'Explosion':10,'ShowLegendKey':False,'DisplayEquation':True,'DisplayRSquared':True,
    'Smooth':False,'ReversePlotOrder':True,'LogBase':10,'Separator':' / ',
}
NOTES = {
    'Scale':'Check manual bounds against every plotted value. A category axis cannot take a numeric bound unless it represents numeric X data.',
    'IsAuto':'The automatic switch can supersede a previously fixed measurement. Verify the effective value after recalculation.',
    'Log':'Use positive source values on a logarithmic scale. Reject an invalid base before proposing a change.',
    'NumberFormat':'Check whether the format is linked to source data. A percentage formatter expects a fraction such as 0.12 for 12%.',
    'Gridlines':'Check whether the corresponding axis exists. A gridline is separate from the axis line and its tick marks.',
    'Unit':'A value step and a calendar interval have different meanings. Inspect the axis type and displayed units.',
    'Tick':'Validate label collisions at both ends of the axis and distinguish label spacing from major tick spacing.',
    'Marker':'Use only on a series type that supports markers. Check the marker outline and interior independently.',
    'Bubble':'Check the size series on a compatible bubble chart. These settings do not create bubble data.',
    'Explosion':'Applicable to compatible pie or doughnut slices. Avoid separation that obscures labels or implies a different numeric share.',
    'Font':'Inspect text legibility and fallback fonts at final output size. Keep numeric and category content intact.',
    'Transparency':'Use a fraction between 0 and 1. A fully transparent layer may hide a valid data point.',
    'RGB':'Pass a #RRGGBB color. Readback may expose a numeric Office color. Preserve enough contrast against the background.',
    'Fill':'Check fill visibility and whether a pattern or gradient overrides the solid color.',
    'Line':'Inspect stroke visibility, dash style and overlap with neighboring elements at the final display size.',
    'Percentage':'Use only where the chart type displays point shares. Compare a displayed label with its value divided by the category total.',
    'Button':'Check the PivotLayout binding. Buttons are UI controls, separate from the field filters they expose.',
    'Page':'Verify the page field orientation and item caption. Recheck selected items and totals after a filter change.',
    'Grand':'Review grand totals separately from field subtotals. Compare against a direct calculation with the same visible records.',
    'Print':'Check the rendered page boundaries separately from screen layout before claiming the report prints as intended.',
    'Layout':'Confirm compact, tabular or outline layout and check for clipped text or a changed occupied range.',
    'Style':'Confirm this style exists on the installed host. Style presets can change several elements at once.',
    'Refresh':'Check the local data range and dependent objects. Refresh alone cannot expand a fixed source reference.',
    'Calculation':'Use a numeric enum from the pivot schema. Check BaseField and BaseItem requirements and distinguish the aggregate from Show Values As.',
}
WORD = {
    'section':'Use the section boundary to identify the page setup. Recheck page flow and inherited headers in adjacent sections.',
    'header':'Check primary, first or even story and LinkToPrevious. A shared header can affect multiple sections.',
    'footer':'Inspect links and page-number fields before touching this story. Check both first-page and even-page overrides.',
    'table':'Inspect the physical cell grid and merged areas. Check row splitting and layout after changing table dimensions.',
    'cell':'Enumerate physical cells with scope.table. Preserve inner text and the end-of-cell mark, including on merged cells.',
    'row':'Use scope.table and recheck vertical merges. A row operation may be unavailable on nonuniform tables.',
    'column':'Use scope.table. Inspect the actual grid and current autofit setting before changing a column dimension.',
    'border':'Use scope.table and optionally scope.cell. Identify the exact edge. Verify neighboring edges separately.',
    'field':'Read the current code and result separately. Do not evaluate a new external field or execute untrusted content.',
    'control':'Check control type and locks first. Color and Appearance require host and compatibility 15 or later.',
    'toc':'Check that the item is a native TOC. Verify heading level coverage and displayed page numbers after updating.',
    'inline':'Confirm the item is inline and identify its paragraph. Check aspect ratio and neighboring text after a resize.',
    'shape':'Check anchor, wrapping and current position. Crop attributes require a picture. Keep unrelated canvas items intact.',
    'chart':'Check live chart type and enabled elements. For deeper targets inspect chart_schema and use chart_format.',
    'ole':'Inspect accessible metadata only. Never activate the embedded server or follow an external link.',
    'equation':'Inspect the equation span and adjacent characters. A display change should preserve its mathematical expression.',
    'paragraph':'Identify the main-story paragraph and any list membership. Check the resulting text flow and direct formatting.',
    'style':'Confirm the actual style, base and next-style chain. A style edit can affect every paragraph that inherits it.',
    'range':'Use explicit story-relative start and end. Check mixed formatting across runs and preserve all surrounding marks.',
}


def chart_keys(props, group, traits, word):
    base = list(props[group])
    if word:
        base=[x for x in base if 'FieldButtons' not in x]
    if group=='axis':
        base.extend('TickLabels.'+p for p in props['font'])
    for family in traits.split():
        base.extend(props[family])
    return list(dict.fromkeys(base))


def generate(add, tools, root, compact):
    props={k:v.split() for k,v in json.loads((root/'bridge/office_properties.json').read_text('utf8')).items()}
    for host in ['Word', 'Excel', 'PivotTable']:
        word=host=='Word'
        pivot=host=='PivotTable'
        names=('pagepilot_object_edit pagepilot_objects' if word else
               'workspace_excel_edit workspace_excel_info workspace_excel_read')
        for selector, group, check, traits in ([(a,b,c,'') for a,b,c in PIVOT] if pivot else CHART):
            if word and group=='box':
                continue
            keys=chart_keys(props, group, traits, word)
            for key in keys:
                # The direct styling family is conditional on COM support.
                # Never infer a numeric enum from a translated display name.
                value=VALUES.get(key.removeprefix('TickLabels.') if key.startswith('TickLabels.Font.') else key)
                example=value if value is not None else '<verified scalar>'
                patch={selector:{key:example}}
                note=next((n for k,n in NOTES.items() if k in key),
                          f'Compare {key} on the selected {selector} with the requested value. Preserve sibling settings.')
                title=f'{host} {selector} {key}'
                key_words=' '.join(re.findall('[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+',key))
                if word:
                    op='chart_format'
                    read=dict(kind='chart',scope=dict(chart_properties={selector:[key]}))
                    edit=dict(operation=op,parameters=dict(properties=patch))
                    short=f'Word chart_format → parameters.properties. Probe scope.chart_properties={compact(read["scope"]["chart_properties"])} first.'
                    detail=(f'{check} Read with document.path and {compact(read)}. If {selector}.{key} is in unavailableProperties, stop. '
                            f'On its fresh chart handle the edit fragment is {compact(edit)}. {note} Reinspect this selector after the write.')
                else:
                    op='pivot_edit' if pivot else 'chart_edit'
                    action=dict(op=op,sheet='Summary' if pivot else 'Dashboard',name='ByRegion' if pivot else 'Volume',properties=patch)
                    short=f'Excel {op} → properties["{selector}"]["{key}"]. {check}'
                    detail=(f'Read properties="{"pivot" if pivot else "chart"}" and match the saved object name and sheet. '
                            f'Action pattern {compact(action)}. {note} '
                            f'Check the returned properties for {selector} and the new paper reference. Unsupported settings can reject the entire batch.')
                if value is None:
                    detail+=' Replace the placeholder with the documented scalar of the installed interface. Native enums are integers.'
                else:
                    detail+=' The example value is illustrative. Check support and units for this object.'
                add('setting',title+','+key_words,names,short,detail)
    source=(root/'src/ObjectTools.cs').read_text('utf8')
    rows=re.findall(r'\{"(\w+)",new\[\]\{([^}]+)\}\}',source.split('static string S(')[0])
    if {kind for kind,_ in rows}!=set(WORD):
        raise ValueError('Review the changed Word property catalog.')
    for kind,raw in rows:
        for key in re.findall(r'"([^"]+)"',raw):
            if kind=='chart' and key in props['chart']:
                # chart_format is the more precise path for these shared keys.
                continue
            names='pagepilot_objects' if kind=='ole' else 'pagepilot_object_edit pagepilot_objects'
            short=f'Inspect Word kind={kind}, property {key}. '+WORD[kind]
            detail=f'Use the current document.path and enumerate kind={kind}. Confirm {key} is returned and available. '
            if kind=='ole':
                detail+='Use read-only metadata or inspect the embedded payload without activating it.'
            else:
                detail+=('For an authorized change on that fresh handle use operation=set with properties='
                         +compact({key:'<value of inspected type>'})+'. Replace the placeholder with the requested typed scalar. '
                         'A missing interface or mixed state needs inspection. Do not submit null or a guessed enum. '
                         f'Read {kind} again for the effective value of {key}.')
            add('setting',f'Word {kind} {key}',names,short,detail)
