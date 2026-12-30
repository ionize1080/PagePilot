"""Reusable synthetic live-API and native Excel fixtures. Contains no user documents."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import sys
import shutil
import secrets
import json

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tests'))
from workspace_regression import fixtures


def office_variant(source, target, old, new):
    with ZipFile(source) as src, ZipFile(target, 'w', compression=ZIP_DEFLATED) as out:
        for name in src.namelist():
            data = src.read(name)
            if name == '[Content_Types].xml':
                assert old in data
                data = data.replace(old, new)
            out.writestr(name, data)


def inputs(folder):
    raw = fixtures(folder / 'fixtures')
    for name in ['report.docx', 'text.pdf', 'scan.pdf', 'chart.png']:
        shutil.copyfile(raw / name, folder / name)
    office_variant(raw / 'slides.pptx', folder / 'brief.ppsx',
                   b'presentationml.presentation.main+xml', b'presentationml.slideshow.main+xml')
    office_variant(raw / 'revenue.xlsx', folder / 'sales.xlsm',
                   b'openxmlformats-officedocument.spreadsheetml.sheet.main+xml', b'ms-excel.sheet.macroEnabled.main+xml')
    markers = []
    for i in range(8):
        marker = 'QA' + str(i+1) + '-' + secrets.token_hex(3).upper()
        markers.append(marker)
        (folder / f'evidence-{i+1}.txt').write_text(
            'Region study. Copy only the final confirmation code and location.\n' +
            ''.join(f'访谈{j}。本组的说明仅供核对资料来源，统计结果以分析底稿为准。' for j in range(100)) +
            '\nConfirmation code: ' + marker + '\n', encoding='utf-8')
    (folder / 'markers.json').write_text(json.dumps(markers))
    return folder


if __name__ == '__main__':
    inputs(ROOT / '.temp' / 'agent-live' / 'inputs')
