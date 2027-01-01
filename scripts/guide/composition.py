"""Word reporting patterns and exact layout combinations. A recipe is guidance,
never a macro. Its steps are checked separately at each host boundary."""
from pathlib import Path
import runpy
import statistics

FUNCTIONS={
    'SUM':(sum,'total','合计','Use additive observations with no intervening totals. Reconcile an independent sum.'),
    'MIN':(min,'minimum','最小值','Confirm the smallest observation from the indicated cells, including any ties.'),
    'MAX':(max,'maximum','最大值','Keep the maximum distinct from the sum. Match its original row before describing a peak.'),
    'AVERAGE':(statistics.mean,'mean','平均值','All example observations are numeric. Count the denominator and check rounding before citing a mean.'),
    'COUNT':(len,'numeric count','计数','Use only numeric observations in the reference block. A count of entries does not measure the underlying amount.'),
}


def summary_tables(add,case,compact):
    domain,zh,field,groups,m,rows,caveat=case
    months=[rows[i][0] for i in range(0,8,2)]
    pairs=[[r[2],s[2]] for r,s in zip(rows[::2],rows[1::2])]
    totals=list(map(sum,pairs))
    plan=[r[3]+s[3] for r,s in zip(rows[::2],rows[1::2])]

    def table(data):
        return dict(position='end',rows=len(data),cols=len(data[0]),data=data,autofit='window')

    def report(goal,keywords,names,summary,parts,check):
        title=f'{domain} / {goal}'
        extra=('Report example with fictional inputs. '+compact(parts)+' Readback — '+check+' '+caveat)
        add('case',f'{title},{zh},{keywords}',names,summary,extra)

    # Distinct orientations put the formula in different physical destinations.
    # Expressions deliberately use exact rectangles where subtotals would
    # otherwise include an adjacent numeric row or column.
    for fn,(calc,label,translation,advice) in FUNCTIONS.items():
        for axis in ('ABOVE','LEFT','B2:C5'):
            if axis=='ABOVE':
                body=[[m,*groups]]+[[month,*p] for month,p in zip(months,pairs)]+[[label,'','']]
                entries=[(6,k+2,[row[k] for row in pairs]) for k in range(2)]
                role='per '+field
                inspect='Compare row 6 to the four values above each destination. The column captions identify the two groups.'
            elif axis=='LEFT':
                body=[['Month',*groups,label]]+[[month,*pair,''] for month,pair in zip(months,pairs)]
                entries=[(i+2,4,p) for i,p in enumerate(pairs)]
                role='per month'
                inspect='The first column contains text month labels. The two numeric group cells directly precede each result.'
            else:
                body=[['Month',*groups]]+[[month,*p] for month,p in zip(months,pairs)]+[[label,'','']]
                entries=[(6,2,[v for p in pairs for v in p])]
                role='entire matrix'
                inspect='Only B2:C5 contributes. Exclude the caption row, the label column and the new result row from the rectangle.'
            expression=f'={fn}({axis})'
            formulas=[dict(row=r,col=c,formula=expression) for r,c,_ in entries]
            expected={f'R{r}C{c}':calc(vals) for r,c,vals in entries}
            report(f'Word {fn} {role}',f'{fn}({axis}),Word表格{translation}',
                   'pagepilot_table_layout pagepilot_objects word_live_add_table',
                   f'For the {m} {label} {role}, place {expression} in empty cells only. {advice}',
                   dict(word_live_add_table=table(body),pagepilot_table_layout=dict(formulas=formulas)),
                   'Create the table only for a requested new example. Otherwise inspect the existing grid. Bind document.path and the actual one-based table_index separately. '
                   f'{inspect} Expect {compact(expected)}. Inspect field codes as well as displayed numbers. Existing fields or inline objects block formula insertion.')

    actual=sum(totals)
    baseline=sum(plan)
    gap=actual-baseline
    headers=['Month',m,'Plan','Gap']
    detail=[[label,x,y,x-y] for label,x,y in zip(months,totals,plan)]
    monthly=[headers]+detail
    report('Word variance table','variance table,三线表差异',
           'word_live_add_table pagepilot_table_layout pagepilot_objects',
           f'Create a four-column monthly {m} table with signed gaps. Use a repeated first header row and three horizontal rules.',
           dict(word_live_add_table=table(monthly),pagepilot_table_layout=dict(three_line=True,header_rows=1,repeat_header=True,keep_rows=True)),
           f'Inspect the bound body insertion point and resulting physical cells before applying the second step to the new table. '
           f'Check column totals {actual}, {baseline} and {gap}. Preserve minus signs and inspect the header on continuation pages.')
    negative=[i+2 for i,row in enumerate(detail) if row[-1]<0]
    if negative:
        report('Word highlight negative gaps','cell_shading,表格负数着色',
               'word_live_format_table pagepilot_objects',
               f'After checking monthly {m} gaps, shade only column 4 at table rows {negative}. Keep numeric signs legible without color.',
               dict(inspected_grid=monthly,word_live_format_table=dict(cell_shading=[[r,4,'#FBE1CB'] for r in negative],
                                                                      cell_alignment=[[0,4,'right']])),
               'Bind the actual table_index and compare all physical row numbers. For merged grids use the returned cell coordinates. '
               'Check that positive and zero gaps remain unshaded. A negative variance alone does not imply adverse performance.')
    report('Word header emphasis','cell_bold,加粗表头',
           'word_live_format_table pagepilot_objects',
           f'Apply a rectangular table header to the {m} comparison. Center text, bold each first-row cell, and leave other rows unchanged.',
           dict(inspected_grid=monthly,word_live_format_table=dict(cell_bold=[[1,c,True] for c in range(1,5)],cell_alignment=[[1,0,'center']],cell_shading=[[1,0,'#D5E8F0']])),
           f'Match the table_index to headers {compact(headers)} before editing. Check all four first-row cells. Row 2 should still contain {compact(detail[0])} with its prior styling.')
    report('Word group headers','merge_cell,合并表头',
           'pagepilot_object_edit pagepilot_objects pagepilot_table_layout',
           f'For a two-tier {m} header, inspect the two adjacent cells above {groups[0]} and {groups[1]}. Use merge_cell once with fresh handles.',
           dict(inspected_grid=[['Period',field,''],['Month',*groups]]+[[month,*p] for month,p in zip(months,pairs)],
                pagepilot_object_edit=dict(operation='merge_cell',parameters=dict(other_handle='<fresh R1C3>')),
                pagepilot_table_layout=dict(header_rows=2,repeat_header=True)),
           'Use the R1C2 handle as the primary target. Verify R1C3 is truly empty, then re-enumerate physical cells. Check the two group labels under the merged text before enabling repeated headers.')
    peak=months[totals.index(max(totals))]
    text=f'{domain} recorded {actual:,} {m} across four months against a plan of {baseline:,}.'
    second=f'The signed gap was {gap:+,}. The first month at the maximum of {max(totals):,} was {peak}.'
    report('Word narrative and numbered caption','numbered caption,报告题注',
           'pagepilot_insert_caption pagepilot_context word_live_insert_paragraphs',
           f'Keep a short factual finding separate from the native numbered caption for the {m} table. Check the current table paragraph after any text insertion.',
           dict(word_live_insert_paragraphs=dict(paragraphs=[text,second],position='end',style='Normal'),
                pagepilot_insert_caption=dict(label='Table',title=domain+' by month',position=0)),
           'Use the actual caption label installed in Word. Add the exact current document and paragraph of the table. Verify the SEQ field above that table, its ordinal relative to preceding captions, and both body paragraphs.')
    report('DOCX executive brief','report layout,执行摘要',
           'agent_publish agent_note agent_memory',
           f'Build an ordered two-part {domain.lower()} report from saved findings and method notes. Keep evidence and assumptions together.',
           dict(notes=[dict(key='findings',text='## Findings\n'+text+'\n'+second),
                       dict(key='method',text='## Method\nMonthly totals were calculated from '+field+' groups '+', '.join(groups)+'.\n'+caveat)],
                agent_publish=dict(parts=['note:findings','note:method'],title=domain,format='docx',layout='report')),
           'Use new note keys if these names already exist. Replace sample facts with verified figures and source citations. The title is automatic. Confirm heading order and inspect the new output reference.')
    report('PivotChart refresh sequence','pivot_chart,透视图关联',
           'workspace_excel_edit workspace_excel_read workspace_excel_info',
           f'Create a {domain.lower()} pivot grouped by {field} and bind a native column PivotChart. Use field_buttons=false for a clean dashboard.',
           dict(workspace_excel_edit={'file_id':'','actions':[
               dict(op='write_range',sheet='Sheet1',values=[['Month',field,m,'Plan']]+rows),
               dict(op='pivot',source_sheet='Sheet1',source_range='A1:D9',target_sheet='Summary',name='ByGroup',
                    rows=[field],values=[dict(field=m,aggregate='sum',name='Observed')]),
               dict(op='pivot_chart',sheet='Summary',pivot_name='ByGroup',target_sheet='Dashboard',name='Volumes',title=domain,type='column',field_buttons=False)]}),
           f'Check pivot_sheet=Summary and pivot_name=ByGroup, then compare category totals with {compact(dict(zip(groups,map(sum,zip(*pairs)))))}. '
           'For more rows chain the saved file reference and revision, update the source, then refresh_pivot with the expanded source range. Check the binding again.')
    report('Excel dual axis to Word','Excel combo,组合图迁移',
           'workspace_excel_edit workspace_excel_read pagepilot_object_create',
           f'Keep the Excel calculation trace for {domain.lower()} and chart {m} versus plan attainment. A Word reproduction needs a separate approved chart with literal series.',
           dict(workspace_excel_edit={'file_id':'','actions':[
               dict(op='write_range',sheet='Sheet1',values=[['Month',m,'Plan','Ratio']]+[[label,x,y] + [None] for label,x,y in zip(months,totals,plan)]),
               dict(op='formula',sheet='Sheet1',range='D2:D5',formula='=B2/C2'),
               dict(op='format',sheet='Sheet1',range='D2:D5',number_format='0.0%'),
               dict(op='chart',sheet='Sheet1',range='A1:D5',target_sheet='Dashboard',type='combo',name='ActualAndRatio',title=domain),
               dict(op='verify',sheet='Sheet1',range='B2:D5')]}),
           f'Expect three numeric series. Inspect the last series on the secondary axis. The four fractions are approximately {compact([round(x/y,5) for x,y in zip(totals,plan)])}. Match the destination Word categories to the worksheet months with no external link.')
    return_column=next(name for name in ('Team','Assignment','LookupResult') if name not in (field,m))
    report('Literal import and lookup','import then lookup,导入后查找',
           'workspace_excel_edit workspace_excel_read',
           f'Enrich {domain.lower()} rows from a second workbook keyed by {field}. Reject duplicate mapping keys and explicitly flag missing matches.',
           dict(source_preview=[['Month',field,m,'Plan']]+rows,mapping_preview=[[field,return_column],[groups[0],'A'],[groups[1],'B']],
                actions=[dict(op='import_range',file_id='F1',source_sheet='Data',source_range='A1:D9',target_sheet='Raw'),
                         dict(op='import_range',file_id='F2',source_sheet='Map',source_range='A1:B3',target_sheet='Keys'),
                         dict(op='transform',sheet='Raw',range='A1:D9',target_sheet='Joined',lookup=dict(sheet='Keys',range='A1:B3',left_key=field,right_key=field,columns=[return_column],duplicates='error',if_not_found='CHECK')),
                         dict(op='verify',sheet='Joined',range='A1:E9')]),
           'Substitute actual file IDs, revisions and source sheet names. Inspect Joined for eight detail rows, four A and four B labels, no CHECK values and unchanged totals. Keep the two literal imports separate from source formulas.')


def layouts(add,compact):
    indents=[
        ('first-line two characters','首行两字符',dict(first_line='2ch'),'Only the first line moves relative to the rest. Keep the left edge of subsequent lines fixed.'),
        ('character hanging reference','悬挂两字符',dict(left_indent='2ch',first_line='-2ch'),'The first line remains at the margin. Later lines align two characters inward. Check a wrapped entry.'),
        ('half inch hanging entry','悬挂英寸',dict(left_indent='0.5in',first_line='-0.5in'),'References wrap under the half-inch indent. Do not use spaces to align continuation lines.'),
        ('symmetric quotation','引用左右缩进',dict(left_indent='1cm',right_indent='1cm'),'The quotation narrows equally on both sides. Check long lines against the available column width.'),
        ('first-line reset','取消首行缩进',dict(first_line='0pt'),'Only the first-line offset is reset. Existing whole-paragraph offsets still apply.'),
        ('left inset','左缩进毫米',dict(left_indent='5mm'),'All lines move together. Check existing first-line offsets separately.'),
        ('right inset','右缩进磅',dict(right_indent='18pt'),'Reserve space at the right without moving the left edge or changing alignment.'),
        ('book paragraph','首行半英寸',dict(first_line='0.5in'),'A physical offset is independent of character pitch. Inspect the first line after changing the font.'),
        ('one character list','列表悬挂',dict(left_indent='2ch',first_line='-1ch'),'The first line begins one character inside the margin, the remainder two. Check for native list indents.'),
        ('centered caption','题注居中',dict(alignment='center',first_line='0pt'),'Check the centered caption on its own paragraph. Preserve any SEQ field and numbering.'),
        ('justified body','正文两端对齐',dict(alignment='justify',first_line_chars=2),'Check the last line and mixed-script spacing. first_line_chars already defines the indent.'),
        ('right aligned attribution','落款右对齐',dict(alignment='right',right_indent='2ch'),'Inspect the signature block without changing earlier paragraphs or inserting trailing spaces.'),
    ]
    rhythm=[
        ('exact spacing','固定行距',dict(line_spacing='exact 20pt',snap_to_grid=False),'Verify fixed 20 pt leading. Inspect tall characters and inline marks for clipping.'),
        ('minimum spacing','最小行距',dict(line_spacing='at_least 16pt'),'The floor is 16 pt. Tall glyphs can expand the line. Check the actual Word spacing rule.'),
        ('one and a half','一点五倍',dict(line_spacing='1.5x'),'This is a proportional line height. Do not interpret it as 1.5 points.'),
        ('double spaced','双倍行距',dict(line_spacing='double'),'Check reflow and page count with the new double spacing.'),
        ('fractional multiple','多倍行距',dict(line_spacing='1.25x',snap_to_grid=False),'Use a multiple independent of the line grid. Compare the effective height to the font size.'),
        ('before half line','段前半行',dict(space_before='0.5line'),'Inspect the relative before spacing. Preserve any existing space after.'),
        ('after six points','段后六磅',dict(space_after='6pt'),'Confirm the after spacing, keeping the next paragraph’s own before spacing unchanged.'),
        ('automatic before','自动段前',dict(space_before='auto'),'Inspect the automatic setting. The resulting physical gap depends on the style and context.'),
        ('compact paragraph','紧凑段距',dict(space_before='0pt',space_after='0pt',line_spacing='single'),'Only explicitly requested compact blocks should have both paragraph gaps zeroed.'),
        ('avoid split','段中不分页',dict(keep_together=True,widow_control=True),'Check that the paragraph fits a page. A keep flag cannot fit an oversized block.'),
        ('preserve next','与下段同页',dict(keep_with_next=True),'Use on the intended lead paragraph. A long chain of keep flags can displace a whole section.'),
        ('letter spacing reset','普通字距',dict(letter_spacing='normal'),'The letter spacing returns to zero without changing the font family.'),
        ('mixed scripts','中英文字体',dict(east_asia='SimSun',ascii='Times New Roman',font_size_pt=10.5),'Inspect both Latin and East Asian runs. Confirm installed font names and half-point size.'),
        ('loose tracking','加宽字距',dict(letter_spacing='1pt'),'Check one point of extra character spacing and inspect long lines for overflow.'),
    ]
    for name,cn,fields,note in indents:
        for variant,alias,spacing,verify in rhythm:
            fragment=dict(start=7,end=7,**fields,**spacing)
            add('case',f'Word {name} and {variant},{cn},{alias}','pagepilot_text_layout pagepilot_context word_live_get_paragraph_format',
                f'For {name} with {variant}, set only the requested values. {note}',
                'Layout example '+compact(fragment)+'. Bind the current document.path and replace paragraph 7 with the inspected one-based position. '
                f'{verify} Check both the affected text and the next paragraph. If a selection crosses a table or locked control, inspect separate ranges before planning changes.')


def generate(add,tools,root,compact):
    cases=runpy.run_path(str(Path(__file__).with_name('cases.py')))
    for case in cases['scenarios'](root):
        summary_tables(add,case,compact)
    layouts(add,compact)
