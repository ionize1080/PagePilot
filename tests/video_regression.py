"""Inspect only in a caller-selected QA directory, never package the clips.
--generate needs a full FFmpeg encoder on PATH. All reads use shipped programs.
"""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import uuid
from PIL import Image
root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'tests'))
from workspace_client import WorkspaceClient,payload


def generate(folder):
    import shutil
    encoder=shutil.which('ffmpeg')
    assert encoder and 'dist/Media' not in Path(encoder).as_posix()
    def encode(*args):
        subprocess.run([encoder,'-nostdin','-loglevel','error','-y',*args],timeout=100,check=True)
    def clip(name,codec,*extra,size='480x270',pixel='yuv420p'):
        encode('-f','lavfi','-i','testsrc2=size='+size+':rate=12:duration=2',*extra,
               '-threads','3','-c:v',codec,'-pix_fmt',pixel,str(folder/name))
    (folder/'sample.srt').write_text('1\n00:00:00,000 --> 00:00:00,860\nPEAR-777\n\n2\n00:00:01,000 --> 00:00:01,860\nBRIDGE-490\n')
    clip('字幕样片.mp4','libx264','-i',str(folder/'sample.srt'),'-c:s','mov_text')
    encode('-display_rotation:v:0','90','-i',str(folder/'字幕样片.mp4'),'-map','0:v:0','-c:v','copy',str(folder/'vertical.mov'))
    clip('phone.mov','libx265','-tag:v','hvc1','-preset','ultrafast','-x265-params','pools=2:log-level=error',
         '-color_trc','arib-std-b67',pixel='yuv420p10le',size='1920x1080')
    clip('camera-4k.mp4','libx264','-preset','ultrafast',size='3840x2160')
    clip('editing.mov','prores_ks',size='640x360',pixel='yuv422p10le')
    clip('modern.mkv','libaom-av1','-cpu-used','8')
    clip('action.webm','libvpx-vp9','-deadline','realtime','-cpu-used','6')
    clip('old.avi','mjpeg',pixel='yuvj420p')
    clip('movie.flv','flv')
    clip('recorder.wmv','wmv2')
    clip('camera.ts','libx264')
    clip('avchd.m2ts','libx264')
    clip('mpeg.mpg','mpeg2video','-r','25')
    clip('screen.m4v','libx264')
    clip('wide.mp4','libx264',size='320x640')
    (folder/'source.ts').write_text('export const answer = 42;')
    (folder/'bad.mp4').write_text('#EXTM3U\nhttps://invalid.invalid/unused\n')


def inspect(folder, generated):
    with TemporaryDirectory(prefix='pp-video-') as temp:
        wid=uuid.uuid4().hex
        (Path(temp)/(wid+'.json')).write_text(json.dumps(dict(id=wid,sources=[dict(id='src',kind='folder',path=str(folder))])))
        c=WorkspaceClient(root/'dist',temp)
        try:
            def call(name,**args):return c.call('workspace_'+name,workspace_id=wid,**args)
            entries=payload(call('list',directory_id='src:',limit=100))['entries']
            if generated:
                ids={e['name']:e['id'] for e in entries}
                assert 'answer = 42' in str(payload(call('read',file_id=ids['source.ts'])))
                assert call('view',file_id=ids['bad.mp4']).get('isError')
                assert call('view',file_id='other:').get('isError')
                args={'file_id':ids['字幕样片.mp4']}
                assert 'PEAR-777' in str(payload(call('read',**args)))
                assert 'BRIDGE-490' in str(payload(call('search',**args,query='BRIDGE')))
                for bad in [dict(at_seconds=-1),dict(at_seconds=2),dict(start_seconds=1,end_seconds=.5),
                            dict(at_seconds=1,start_seconds=.5),dict(expected_revision='stale'),dict(page=2),
                            dict(region=[0,0,500,500])]:
                    assert call('view',**args,**bad).get('isError'),bad
                detail=payload(call('view',**args,at_seconds=.5,region=[0,0,500,500]))
                assert detail['width']==240 and detail['height']==135
                interval=payload(call('view',**args,start_seconds=.5,end_seconds=1.6))
                assert .5<min(interval['sample_seconds'])<max(interval['sample_seconds'])<1.6
                print('PASS embedded text cues, TypeScript, grant, invalid, stale, crop and interval')
            results=[]
            for e in entries:
                name=e['name']
                if name in ['source.ts','bad.mp4','sample.srt']:continue
                assert e['supported'] and not e['overLimit'],name
                args=dict(file_id=e['id'],expected_revision=e['revision'])
                start=time.monotonic()
                meta=payload(call('outline',**args))['video']
                item=call('view',**args)
                contact=payload(item)
                frames=contact['sample_seconds']
                assert len(frames)==6 and all(t is not None for t in frames),(name,frames)
                data=[p['data'] for p in item['content'] if p['type']=='image']
                assert len(data)==1
                with Image.open(io.BytesIO(base64.b64decode(data[0]))) as im:
                    assert im.size in [(1200,506),(810,888)]
                    im.verify()
                ms=round((time.monotonic()-start)*1000)
                one=payload(call('view',**args,at_seconds=round(meta['duration_seconds']*.36,3)))
                assert max(one['width'],one['height'])<=1568
                assert abs((one['width']/one['height'])/(meta['width']/meta['height'])-1)<.035,(name,one)
                if name=='vertical.mov':assert one['height']>one['width'] and meta['rotation'] in [90,270]
                if name=='phone.mov':assert meta['pixels']=='yuv420p10le'
                if name=='modern.mkv':assert meta['codec']=='av1'
                digest=hashlib.sha256((folder/name).read_bytes()).hexdigest()
                print('PASS',name,meta['codec'],meta['width'],meta['height'],meta['duration_seconds'],ms,flush=True)
                results.append(dict(file=name,sha256=digest,ms=ms,**meta))
            assert len(results)>=15 if generated else len(results)>0
            return results
        finally:c.close()


if __name__=='__main__':
    folder=Path(sys.argv[1]).resolve()
    generated='--generate' in sys.argv
    if generated:
        assert folder.parent==root/'.temp/v061' and folder.name=='generated'
        folder.mkdir(exist_ok=True)
        generate(folder)
    records=inspect(folder,generated)
    (folder.parent/(folder.name+'-results.json')).write_text(json.dumps(records,indent=2,ensure_ascii=False),encoding='utf-8')
    print('PASS',len(records),'complete metadata + 6 samples + 1 single frame per file via stdio')
