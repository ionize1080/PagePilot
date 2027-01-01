"""Offline verification of both release archives, runtime ledger and renderer patch chain."""
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess
import runpy
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1]).resolve()
VERSION = sys.argv[2] if len(sys.argv) > 2 else '0.6.6'
prefix = f'PagePilot-{VERSION}'
tracked = set(subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT).decode('utf-8').split('\0'))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def ledger(raw):
    pairs = [x.split('  ', 1) for x in raw.decode('utf-8-sig').splitlines()]
    values = {k: v for v, k in pairs}
    assert len(pairs) == len(values)
    return values


def files(archive):
    names = archive.namelist()
    assert len({x.casefold() for x in names}) == len(names)
    for name in names:
        parts = PurePosixPath(name).parts
        assert parts[0] == 'PagePilot' and '..' not in parts and '\\' not in name and ':' not in name
        assert not set(parts) & {'.git', '.temp', '__pycache__', 'Chatbox-1.20.3', '.tasks', 'Workspaces'}
        assert not name.endswith(('.log', '.pyc')) and '.env' not in parts, name
        yield name[len("PagePilot/"):]


sums = ledger((OUT / (prefix + '-SHA256SUMS.txt')).read_bytes())
assert set(sums) == {prefix + '-portable-win-x64.zip', prefix + '-source.zip'}
for filename, expected in sums.items():
    with (OUT / filename).open('rb') as f:
        assert hashlib.file_digest(f, 'sha256').hexdigest() == expected
    print('PASS SHA256', filename, expected)

with zipfile.ZipFile(OUT / (prefix + '-source.zip')) as z:
    sources = set(files(z))
    upstream = 'upstream-source/chatbox-v1.20.3.tar.gz'
    ffmpeg = 'upstream-source/ffmpeg-8.1.4.tar.xz'
    dav='upstream-source/dav1d-1.6.0.tar.xz'
    assert dav in sources
    assert ffmpeg in sources and 'scripts/Build-Media.sh' in sources
    assert upstream in sources and 'harness/agent-decisions.js' in sources
    assert 'tests/question-frequency.cjs' in sources and 'native/pagepilot-core/Cargo.lock' in sources
    for path in sources:
        data = z.read('PagePilot/' + path)
        if path == dav:
            assert digest(data)=='bf6e056c1260cd0de03bacc41a49c738809750c7c3544ec2629070dc512562b7'
            continue
        if path == ffmpeg:
            assert digest(data)=='8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac'
            continue
        if path == upstream:
            assert len(data) > 1000000
            continue
        assert path in tracked, path
        assert (ROOT / path).read_bytes() == data, path
    print('PASS source whitelist and byte comparison', len(sources))

with zipfile.ZipFile(OUT / (prefix + '-portable-win-x64.zip')) as z:
    runtime = set(files(z))
    read = lambda path: z.read('PagePilot/' + path)
    manifest = ledger(read('manifest.sha256'))
    assert 'native/pagepilot_snapshot.dll' in manifest and read('native/pagepilot_snapshot.dll').startswith(b'MZ')
    assert 'native/pagepilot-core.exe' in manifest and 'PagePilot.dll' in manifest
    guide=runpy.run_path(str(ROOT/'scripts/Build-Guide.py'))
    assert 'native/guide.ppi' in manifest and read('native/guide.ppi')==guide['compile_index'](ROOT/'dist',guide['corpus']())
    assert {'Media/ffmpeg.exe','Media/ffprobe.exe','Media/Build-Media.sh','Media/COPYING.LGPLv2.1','Media/COPYING.dav1d'} <= set(manifest)
    assert read('Media/Build-Media.sh')==(ROOT/'scripts/Build-Media.sh').read_bytes()
    # OCR assets are generated at build time. Verify their exact allowlist
    # and their ledger independently of the tracked bridge source files.
    ocr = set()
    if 'scripts/Prepare-OCR.py' in sources:
        assets = runpy.run_path(str(ROOT / 'scripts/Prepare-OCR.py'))
        pinned = assets['ASSETS']
        crt = assets['CRT']
        assert set(crt) == {'msvcp140.dll','msvcp140_1.dll','vcruntime140.dll','vcruntime140_1.dll'}
        for name, sha in crt.items():
            assert digest(read('bridge/ocr/' + name)) == sha, name
        generated = {'pagepilot-ocr.exe', 'onnxruntime.dll', 'Rust-ThirdPartyNotices.txt',
                     'ONNXRuntime-LICENSE.txt', 'ONNXRuntime-ThirdPartyNotices.txt'}
        ocr = {'bridge/ocr/' + name for name in generated | set(pinned) | set(crt)}
        assert ocr == {name for name in runtime if name.startswith('bridge/ocr/')}
        assert ocr <= set(manifest)
        for name, (_, sha) in pinned.items():
            assert manifest['bridge/ocr/' + name] == sha, name
        assert read('bridge/ocr/pagepilot-ocr.exe').startswith(b'MZ')
        assert read('bridge/ocr/onnxruntime.dll').startswith(b'MZ')
        assert b'ort-sys ' in read('bridge/ocr/Rust-ThirdPartyNotices.txt')
        print('PASS OCR runtime, models and notices', len(ocr))
    assert len(manifest) > 1000
    assert set(manifest) <= runtime
    for path in runtime:
        data = read(path)
        if path in manifest:
            assert digest(data) == manifest[path], path
        elif path != 'manifest.sha256':
            assert path in tracked and (ROOT / path).read_bytes() == data, path
        if path.startswith(('bridge/', 'vendor/')) and path not in ocr:
            assert (ROOT / path).read_bytes() == data, path
    chain = {}
    changes = json.loads(read('Chatbox/provenance.json'))['changes']
    for change in changes:
        name = change['file']
        if name in chain:
            assert change['beforeSha256'] == chain[name], name
        chain[name] = change['afterSha256']
    for name, sha in chain.items():
        data = read('Chatbox/native/' + name)
        assert digest(data) == sha and b'desktopQA' not in data and b'fixture-not-a-key' not in data
        if name.startswith('dist/renderer/') and name.endswith('.js'):
            subprocess.run(['node', '--input-type=module', '--check'], input=data, check=True)
    renderer = read('Chatbox/native/dist/renderer/js/index.TlLbGKvw.js')
    for module in [*ROOT.glob('harness/agent-*.js'), *ROOT.glob('chatbox/agent-*.js')]:
        assert module.read_bytes() in renderer, module.name
    assert b'agent_ask' in renderer
    print('PASS runtime files', len(runtime), 'manifest', len(manifest), 'verified patches', len(changes))
