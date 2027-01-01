"""Build-time only. Acquire pinned PP-OCR and CPU runtime assets, no Python ML environment."""
import argparse
import hashlib
import json
import os
import subprocess
import shutil
import time
import urllib.request
from pathlib import Path
from zipfile import ZipFile

MODELS = 'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6/'
ASSETS = {
    'det.onnx': (MODELS+'det/PP-OCRv6_det_tiny.onnx','f42c0fbd294d95eac1a550e131b277dac97462c8025fa4b6c3cec1b7894bd3d5'),
    'rec.onnx': (MODELS+'rec/PP-OCRv6_rec_small.onnx','6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884'),
    'PaddleOCR-LICENSE.txt': ('https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/main/LICENSE','3840c5c0c61c294264d2dd77b8777be6ddd90121ef4e0e64abcd22edea581d6e'),
    'RapidOCR-LICENSE.txt': ('https://raw.githubusercontent.com/RapidAI/RapidOCR/main/LICENSE','3e0af25fdd06aa9586ae97adb00ea927ebe5a3805ac77d2d3a81ce5f55693333'),
}
ORT = ('https://files.pythonhosted.org/packages/8b/f4/6b89e297b93704345f0f3f8c62229bee323ef25682a3f9b4f89a39324950/onnxruntime-1.24.4-cp312-cp312-win_amd64.whl',
       '535b29475ca42b593c45fbb2152fbf1cdf3f287315bf650e6a724a0a1d065cdb')

# All four x64 VC imports of the pinned ONNX Runtime. The Rust executable
# alone does not depend on these. Never resolve them from a user's PATH.
CRT = {
    'msvcp140.dll': 'def46aa6a8f72f27bafac0c43334419486a4d1dcdb6c479a8ef7034b3e1fa4cb',
    'msvcp140_1.dll': '2dd670f874562fbdca5b022df1943d70a57ba91fde559280e3a1daebe4db2380',
    'vcruntime140.dll': '184146852727a9db4eea06178716bec3cdbb1015c911f6b0f915b184ad7775b2',
    'vcruntime140_1.dll': 'e6bfb3662ab4b1969a73441dbe35c96d51441b6bff8cf1fe7430bd5b246ca605',
}


def stage_crt(src, dst):
    files = {}
    for name, digest in CRT.items():
        data = (src / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f'{name}: use --crt-dir with the x64 VC Redistributable 14.50.35719.0')
        files[name] = data
    for name, data in files.items():
        (dst / name).write_bytes(data)


def fetch(cache,url,digest):
    file=cache/url.split('/')[-1]
    if file.is_file() and hashlib.sha256(file.read_bytes()).hexdigest()==digest:
        return file
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url,timeout=60) as reply:
                buf=reply.read(40*1024*1024)
            if hashlib.sha256(buf).hexdigest()!=digest:
                raise ValueError('SHA256 mismatch: '+file.name)
            file.write_bytes(buf)
            return file
        except OSError:
            if attempt==2:
                raise
            time.sleep(1+attempt)


def rust_notices(repo,dst):
    host=next(line.split(': ',1)[1] for line in subprocess.check_output(
        ['rustc','-vV'],text=True).splitlines() if line.startswith('host: '))
    metadata=json.loads(subprocess.check_output([
        'cargo','metadata','--format-version=1','--offline','--locked',
        '--filter-platform',host,'--manifest-path',str(repo/'native/pagepilot-ocr/Cargo.toml')]))
    notices=[]
    for dep in sorted(metadata['packages'],key=lambda d:d['name']):
        if dep['source'] is None:
            continue
        folder=Path(dep['manifest_path']).parent
        paths=[p for p in sorted(folder.iterdir()) if p.is_file() and
               p.name.lower().startswith(('license','copyright','notice'))]
        if not paths:
            raise ValueError('Review dependency license: '+dep['name'])
        notices.append(f"{dep['name']} {dep['version']} ({dep['license']})")
        notices.extend(p.read_text(encoding='utf-8') for p in paths)
    (dst/'Rust-ThirdPartyNotices.txt').write_text('\n\n'.join(notices),encoding='utf-8',newline='\n')


def main():
    repo=Path(__file__).resolve().parents[1]
    p=argparse.ArgumentParser()
    p.add_argument('--root',type=Path,default=repo/'dist')
    p.add_argument('--cache',type=Path,default=repo/'.temp'/'ocr-models')
    p.add_argument('--crt-dir',type=Path,default=os.environ.get('PAGEPILOT_CRT_DIR') or
                   Path(os.environ.get('SystemRoot','C:/Windows'))/'System32')
    args=p.parse_args()
    dst=args.root/'bridge'/'ocr'
    dst.mkdir(exist_ok=True,parents=True)
    args.cache.mkdir(exist_ok=True,parents=True)
    stage_crt(args.crt_dir, dst)
    shutil.copyfile(repo/'native/pagepilot-ocr/target/release/pagepilot-ocr.exe',dst/'pagepilot-ocr.exe')
    rust_notices(repo,dst)
    for name,spec in ASSETS.items():
        shutil.copyfile(fetch(args.cache,*spec),dst/name)
    with ZipFile(fetch(args.cache,*ORT)) as wheel:
        for source,target in [('capi/onnxruntime.dll','onnxruntime.dll'),('LICENSE','ONNXRuntime-LICENSE.txt'),
                              ('ThirdPartyNotices.txt','ONNXRuntime-ThirdPartyNotices.txt')]:
            (dst/target).write_bytes(wheel.read('onnxruntime/'+source))
    print('Portable OCR assets verified',sum(f.stat().st_size for f in dst.iterdir()),'bytes')


if __name__=='__main__':
    main()
