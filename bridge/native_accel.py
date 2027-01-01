"""Persistent NDJSON bridge to the native Rust `pagepilot-core` accelerator.

Provides transparent, zero-cold-start acceleration for text/code reading,
search, multi-file grep, symbol outlining, directory scanning, and token
estimation. Automatically falls back to pure Python if the binary is absent
or a file requires legacy non-UTF-8 CJK codec handling.
"""
import atexit
import json
import os
from pathlib import Path
import subprocess
import threading

_LOCK = threading.Lock()
_PROC = None
_BIN_CACHE = None
_BIN_CHECKED = False
_MAX_REPLY_BYTES = 8 * 1024 * 1024


def find_binary():
    global _BIN_CACHE, _BIN_CHECKED
    if _BIN_CHECKED:
        return _BIN_CACHE
    _BIN_CHECKED = True
    if os.environ.get('PAGEPILOT_DISABLE_RUST') == '1':
        _BIN_CACHE = None
        return None
    exe = 'pagepilot-core.exe' if os.name == 'nt' else 'pagepilot-core'
    repo_root = Path(__file__).resolve().parent.parent
    # A runtime only loads the packaged binary. Source builds can also
    # exercise the release target, never an environment-provided command.
    candidates = [repo_root / 'native' / exe]
    if (repo_root / 'native' / 'pagepilot-core' / 'Cargo.toml').is_file():
        candidates.append(repo_root / 'native' / 'pagepilot-core' / 'target' / 'release' / exe)
    for candidate in candidates:
        if candidate.is_file():
            _BIN_CACHE = str(candidate)
            return _BIN_CACHE
    _BIN_CACHE = None
    return None


def _shutdown():
    global _PROC
    proc = _PROC
    _PROC = None
    if proc is not None:
        try:
            if proc.stdin:
                proc.stdin.close()
        except OSError:
            pass
        try:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=1.5)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass


atexit.register(_shutdown)


def _ensure_proc():
    global _PROC
    if _PROC is not None and _PROC.poll() is None:
        return _PROC
    binary = find_binary()
    if not binary:
        return None
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
    _PROC = subprocess.Popen(
        [binary, '--serve'],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        creationflags=creationflags,
    )
    return _PROC


def call(op, args=None):
    """Send one NDJSON request to the warm Rust daemon.

    Returns dict result on success, or None if unavailable / fallback requested.
    Raises ValueError on explicit domain errors reported by the engine.
    """
    payload = json.dumps({'op': op, 'args': args or {}}, ensure_ascii=False).encode('utf-8') + b'\n'
    with _LOCK:
        for attempt in range(2):
            try:
                proc = _ensure_proc()
            except OSError:
                return None
            if proc is None:
                return None
            try:
                proc.stdin.write(payload)
                proc.stdin.flush()
                line = proc.stdout.readline(_MAX_REPLY_BYTES)
                if not line or not line.endswith(b'\n'):
                    _shutdown()
                    if attempt == 0:
                        continue
                    return None
                reply = json.loads(line.decode('utf-8'))
            except Exception:
                _shutdown()
                if attempt == 0:
                    continue
                return None
            if reply.get('ok'):
                return reply.get('result')
            if reply.get('fallback'):
                return None
            if reply.get('error'):
                # Re-enter the canonical error path for OS errors, so a
                # share violation retains its EBUSY/permission classification.
                if 'os error ' in reply['error']:
                    return None
                raise ValueError(reply['error'])
            return None
    return None


def available():
    return find_binary() is not None


def engine_info():
    if not available():
        return {'engine': 'python', 'rust_available': False}
    try:
        info = call('health')
        if info:
            return {'engine': 'rust', 'rust_available': True, **info}
    except Exception:
        pass
    return {'engine': 'python', 'rust_available': False}


def read_text(path, start=1, count=50, max_chars=6000, offset=0, max_bytes=100 * 1024 * 1024):
    return call('read_text', {
        'path': str(path),
        'start': start,
        'count': count,
        'max_chars': max_chars,
        'offset': offset,
        'max_bytes': max_bytes,
    })


def search_text(path, query, start=1, scan_units=200, limit=10, case_sensitive=False, whole_word=False, max_bytes=100 * 1024 * 1024, workspace_id='', revision=''):
    return call('search_text', {
        'workspace_id': workspace_id, 'revision': revision,
        'path': str(path),
        'query': query,
        'start': start,
        'scan_units': scan_units,
        'limit': limit,
        'case_sensitive': case_sensitive,
        'whole_word': whole_word,
        'max_bytes': max_bytes,
    })


def grep_files(files, query, max_hits=50, max_per_file=5, context_lines=0, case_sensitive=False, whole_word=False, max_bytes=100 * 1024 * 1024, workspace_id=''):
    return call('grep_files', {
        'workspace_id': workspace_id,
        'files': files,
        'query': query,
        'max_hits': max_hits,
        'max_per_file': max_per_file,
        'context_lines': context_lines,
        'case_sensitive': case_sensitive,
        'whole_word': whole_word,
        'max_bytes': max_bytes,
    })


def outline_text(path, start=1, count=40, max_bytes=100 * 1024 * 1024):
    return call('outline_text', {
        'path': str(path),
        'start': start,
        'count': count,
        'max_bytes': max_bytes,
    })


def scan_dir(path, ignored, cursor=0, limit=40, scan_budget=2000):
    return call('scan_dir', {
        'path': str(path),
        'ignored': sorted(ignored),
        'cursor': cursor,
        'limit': limit,
        'scan_budget': scan_budget,
    })


def estimate_tokens(text):
    res = call('estimate_tokens', {'text': text})
    return res['tokens'] if res else None
