"""Whitelist-only package assembly. No user profiles, credentials or caches."""
import argparse
import hashlib
from pathlib import Path
import zipfile

parser=argparse.ArgumentParser()
parser.add_argument('--output',required=True)
parser.add_argument('--chatbox-source',required=True)
parser.add_argument('--version',default='0.6.2')
args=parser.parse_args()
repo=Path(__file__).resolve().parents[1]
out=Path(args.output).resolve()
out.mkdir(parents=True,exist_ok=True)
skip={'__pycache__','.git','node_modules','.pytest_cache','bin','obj','data','target'}
def put_tree(z,folder,prefix):
    for p in sorted(folder.rglob('*')):
        if p.is_file() and not any(x in skip for x in p.relative_to(folder).parts):
            z.write(p,str(Path(prefix)/p.relative_to(folder)))
version=args.version
if not __import__('re').fullmatch(r'\d+\.\d+\.\d+(?:-[a-z0-9.]+)?',version):raise ValueError('Invalid release version')
portable=out/f'PagePilot-{version}-portable-win-x64.zip'
inventory=set((repo/'dist/manifest.sha256').read_text('utf-8').splitlines())
for name in ('pagepilot-ocr.exe','det.onnx','rec.onnx','onnxruntime.dll','PaddleOCR-LICENSE.txt','RapidOCR-LICENSE.txt','ONNXRuntime-LICENSE.txt','ONNXRuntime-ThirdPartyNotices.txt','Rust-ThirdPartyNotices.txt'):
    relative='bridge/ocr/'+name
    if hashlib.sha256((repo/'dist'/relative).read_bytes()).hexdigest()+'  '+relative not in inventory:
        raise ValueError('Missing or stale OCR runtime: '+name)
with zipfile.ZipFile(portable,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
    for name in ['PagePilot.dll','PagePilot.Manager.exe','manifest.sha256','Python','Browser','Chatbox','bridge','vendor','Media']:
        p=repo/'dist'/name
        if not p.exists():raise FileNotFoundError(p)
        # Runtime node_modules are required; filter only caches here.
        if p.is_dir():
            for f in sorted(p.rglob('*')):
                if f.is_file() and f.name.lower()!='debug.log' and not {'__pycache__','.git','.pytest_cache'}&set(f.relative_to(p).parts):
                    z.write(f,str(Path('PagePilot')/name/f.relative_to(p)))
        else:z.write(p,'PagePilot/'+name)
    core=repo/'dist/native/pagepilot-core.exe'
    if core.is_file():
        entry=hashlib.sha256(core.read_bytes()).hexdigest()+'  native/pagepilot-core.exe'
        if entry not in (repo/'dist/manifest.sha256').read_text('utf-8').splitlines():
            raise ValueError('Native accelerator missing from integrity manifest or changed')
        z.write(core,'PagePilot/native/pagepilot-core.exe')
    for name in ['scripts','docs']:
        put_tree(z,repo/name,'PagePilot/'+name)
    for name in ['README.md','LICENSE','THIRD-PARTY-NOTICES.md','Enable.cmd','Disable.cmd','Enable-Machine.cmd','Disable-Machine.cmd','Rollback-Machine.cmd','Manager-Machine.cmd','Replace-Machine.cmd','requirements-lock.txt','runtime.example.json']:
        z.write(repo/name,'PagePilot/'+name)
source=out/f'PagePilot-{version}-source.zip'
with zipfile.ZipFile(source,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
    for name in ['manager','src','shared','bridge','chatbox','harness','native','vendor','scripts','tests','docs']:
        if (repo/name).exists():
            put_tree(z,repo/name,'PagePilot/'+name)
    for name in ['build.ps1','global.json','README.md','LICENSE','THIRD-PARTY-NOTICES.md','Enable.cmd','Disable.cmd','Enable-Machine.cmd','Disable-Machine.cmd','Rollback-Machine.cmd','Manager-Machine.cmd','Replace-Machine.cmd','requirements-lock.txt','runtime.example.json']:
        z.write(repo/name,'PagePilot/'+name)
    z.write(args.chatbox_source,'PagePilot/upstream-source/chatbox-v1.20.3.tar.gz')
    media=repo/'.temp/media/ffmpeg-8.1.4.tar.xz'
    if hashlib.sha256(media.read_bytes()).hexdigest()!='8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac':
        raise ValueError('FFmpeg source checksum mismatch')
    z.write(media,'PagePilot/upstream-source/'+media.name)
    dav=repo/'.temp/media/dav1d-1.6.0.tar.xz'
    if hashlib.sha256(dav.read_bytes()).hexdigest()!='bf6e056c1260cd0de03bacc41a49c738809750c7c3544ec2629070dc512562b7':
        raise ValueError('dav1d source checksum mismatch')
    z.write(dav,'PagePilot/upstream-source/'+dav.name)
hashes=[]
for p in [portable,source]:
    digest=hashlib.file_digest(p.open('rb'),'sha256').hexdigest()
    hashes.append(digest+'  '+p.name)
    print(p.name,p.stat().st_size,digest)
(out/f'PagePilot-{version}-SHA256SUMS.txt').write_text('\n'.join(hashes)+'\n',encoding='ascii')
