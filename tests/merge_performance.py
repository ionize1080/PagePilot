"""Reproducible offline DOCX merge scaling and correctness probe."""
import argparse
import io
import json
import sys
import tempfile
import time
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
sys.path.insert(0, str(Path(__file__).resolve().parent))
from docx_merge_regression import tempdoc, merge, W, Document


def fixtures(folder, count, rows, slim):
    sample = io.BytesIO()
    tempdoc(1, sample)
    with ZipFile(sample) as z:
        parts = {p:z.read(p) for p in z.namelist()}
    if slim:
        # Use an actual small OPC template for the 500-document boundary.
        from lxml import etree as et
        styles = et.fromstring(parts[merge.STYLES])
        for child in list(styles):
            if child.get(W+'styleId') not in ('Normal','DefaultParagraphFont','Detail','ListNumber','Header','HeaderChar'):
                styles.remove(child)
        parts[merge.STYLES] = et.tostring(styles)
        parts['word/stylesWithEffects.xml'] = parts[merge.STYLES]
    for n in range(count):
        name = folder / f'input-{n:04d}.docx'
        paras = ''.join(f'<w:p><w:r><w:t>body-{n}-{i} 简体中文</w:t></w:r></w:p>' for i in range(rows))
        with ZipFile(name, 'w', ZIP_DEFLATED, compresslevel=1) as z:
            for key,data in parts.items():
                if key == merge.PART:
                    data = data.replace(b'<w:sectPr',paras.encode()+b'<w:sectPr',1)
                z.writestr(key,data)
        yield str(name)


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--counts',type=int,nargs='+',default=[12,50,100])
    p.add_argument('--rows',type=int,default=80)
    p.add_argument('--slim',action='store_true')
    p.add_argument('--profile',action='store_true')
    p.add_argument('--repeat',type=int,default=1)
    p.add_argument('--keep',type=Path)
    args = p.parse_args()
    with tempfile.TemporaryDirectory() as d:
        folder = Path(d)
        files = list(fixtures(folder,max(args.counts),args.rows,args.slim))
        for n in args.counts:
            for k in range(args.repeat):
                output = folder/f'merged-{n}-{k}.docx'
                request = dict(target_filename=str(output),source_filenames=files[:n])
                if args.profile:
                    import cProfile
                    profile = cProfile.Profile()
                    profile.enable()
                start = time.perf_counter()
                plan = merge.prepare(request)
                middle = time.perf_counter()
                result = plan.commit()
                end = time.perf_counter()
                if args.profile:
                    profile.disable()
                    import pstats
                    pstats.Stats(profile).strip_dirs().sort_stats('cumtime').print_stats(24)
                assert result['verified'] and result['audit']['tables'] == n
                assert result['audit']['drawings'] == n and result['audit']['sections'] == n
                doc = Document(output)
                assert len(doc.comments) == n and len(doc.inline_shapes)==n
                assert [p.text for p in doc.paragraphs if p.text.startswith('body-')] == [
                    f'body-{i}-{row} 简体中文' for i in range(n) for row in range(args.rows)]
                with ZipFile(output) as z:
                    assert z.testzip() is None
                    media = sum(p.startswith('word/media/') for p in z.namelist())
                print(json.dumps(dict(n=n,rows=args.rows,prepare_ms=round(1000*(middle-start),2),
                      commit_ms=round(1000*(end-middle),2),total_ms=round(1000*(end-start),2),
                      bytes=output.stat().st_size,media=media,phases=getattr(plan,'timings',{}))),flush=True)
                if args.keep and n==args.counts[-1] and k==args.repeat-1:
                    with args.keep.open('xb') as f:
                        f.write(output.read_bytes())

if __name__=='__main__':
    main()
