"""Local, bounded video inspection; input is a validated workspace path only."""
import io
import json
import math
from pathlib import Path
import re
import subprocess
import threading

FORMATS = {'.mp4':'mov', '.mov':'mov', '.m4v':'mov', '.3gp':'mov', '.3g2':'mov',
           '.mkv':'matroska', '.webm':'matroska', '.avi':'avi', '.flv':'flv',
           '.wmv':'asf', '.asf':'asf', '.mpeg':'mpeg', '.mpg':'mpeg', '.vob':'mpeg',
           '.m2ts':'mpegts', '.mxf':'mxf', '.ogv':'ogg', '.m2v':'mpegvideo'}
TEXT_SUBS = {'mov_text', 'ass', 'ssa', 'subrip', 'webvtt', 'text'}


def container(path):
    suffix = path.suffix.lower()
    if suffix not in {'.ts', '.mts'}:
        return FORMATS.get(suffix)
    # TypeScript and MPEG transport streams share extensions.
    with path.open('rb') as stream:
        head = stream.read(600)
    return 'mpegts' if any(head[base:base+3*stride:stride] == b'GGG'
                           for base,stride in [(0,188),(4,192)]) else None


def executable(name):
    root = Path(__file__).resolve().parents[1]
    folder = root/'Media'
    if (root/'scripts/Build-Media.sh').is_file() and (root/'src/PagePilot.csproj').is_file():
        folder = root/'dist/Media'
    path = folder/(name+'.exe')
    if not path.is_file():
        raise ValueError('缺少随包媒体组件，请使用完整便携包。')
    return path


def _run(name, path, options, *, seek=None, limit=2_000_000, timeout=5):
    fmt = container(path)
    if not fmt or not path.is_absolute() or str(path).startswith('\\\\'):
        raise ValueError('仅支持本机工作区的视频文件。')
    exe = executable(name)
    args = [str(exe), '-v', 'error', '-max_alloc', '134217728', '-protocol_whitelist', 'file',
            '-probesize','8000000','-analyzeduration','8000000','-max_pixels','40000000',
            '-threads','2','-f',fmt]
    if name == 'ffmpeg':
        args += ['-nostdin','-filter_threads','1']
    if seek is not None:
        # Transport streams may have no random access index. Seek before the
        # target, then decode forward from a usable keyframe/SPS.
        if fmt in {'mpegts','mpeg','mpegvideo'}:
            lead=min(4.0,seek) if seek>12 else seek
            if lead<seek:
                args += ['-ss',f'{seek-lead:.3f}']
            options = ['-ss',f'{lead:.3f}',*options]
        elif seek>0:
            args += ['-ss',f'{seek:.3f}']
    args += ['-i',str(path),*options]
    # No shell, network inputs, playlist formats, model options or output files.
    # Limit actual bytes from the pipe, including for malformed subtitle tracks.
    with subprocess.Popen(args, cwd=exe.parent, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0)) as proc:
        timer = threading.Timer(timeout, proc.kill)
        timer.start()
        try:
            data = proc.stdout.read(limit+1)
            if len(data)>limit:
                proc.kill()
                raise ValueError('媒体提取结果过大，请缩短视频或提供字幕文件。')
            if proc.wait()!=0:
                raise ValueError('媒体解码未完成，文件可能损坏、超时或使用了不支持的编码。')
            return data
        finally:
            timer.cancel()
            if proc.poll() is None:
                proc.kill()


def probe(path):
    raw = _run('ffprobe', path, ['-show_entries',
        'format=duration:stream=index,codec_type,codec_name,width,height,duration,sample_aspect_ratio,pix_fmt,color_transfer:stream_disposition=attached_pic:stream_side_data=rotation',
        '-of','json'], limit=65536)
    info = json.loads(raw)
    streams = info.get('streams', [])
    video = next((v for v in streams if v.get('codec_type')=='video' and
                  not v.get('disposition',{}).get('attached_pic')), None)
    if not video:
        raise ValueError('没有可读取的视频轨道。')
    w,h = int(video.get('width',0)),int(video.get('height',0))
    if min(w,h)<=0 or w*h>40_000_000:
        raise ValueError('视频画幅无效或超过 4000 万像素。')
    seconds = float(video.get('duration') or info.get('format',{}).get('duration') or 0)
    if not math.isfinite(seconds) or not 0<seconds<=7*86400:
        raise ValueError('无法可靠确定视频时长或时长超过 7 天。')
    rotation = next((int(s['rotation'])%360 for s in video.get('side_data_list',[]) if 'rotation' in s),0)
    ratio = video.get('sample_aspect_ratio','1:1')
    display_w,display_h = w,h
    if re.fullmatch(r'[1-9][0-9]{0,5}:[1-9][0-9]{0,5}',ratio):
        n,d = map(int,ratio.split(':'))
        if .1<=n/d<=10:
            display_w=round(w*n/d)
    if rotation in {90,270}:
        display_w,display_h=display_h,display_w
    captions = [s['index'] for s in streams if s.get('codec_type')=='subtitle' and s.get('codec_name') in TEXT_SUBS]
    return dict(duration_seconds=round(seconds,3),width=display_w,height=display_h,rotation=rotation,
                codec=video.get('codec_name'),pixels=video.get('pix_fmt'),transfer=video.get('color_transfer'),
                stream=video['index'],audio_tracks=sum(s.get('codec_type')=='audio' for s in streams),
                text_subtitles=captions[:8])


def summary(info):
    sub = 'First embedded text subtitle follows.' if info['text_subtitles'] else 'No readable text subtitles.'
    return (f"Video {info['duration_seconds']} s, {info['width']}x{info['height']}, {info['codec']}. "
            +sub+' Audio not transcribed. workspace_view: 6 samples, or at_seconds for a single frame. Samples do not cover every event.')


def units(path):
    info = probe(path)
    yield 'video metadata', summary(info)
    if not info['text_subtitles']:
        return
    data = _run('ffmpeg',path,['-map','0:'+str(info['text_subtitles'][0]),'-c:s','srt','-f','srt','pipe:1'],
                timeout=12)
    for part in re.split(r'\n\n+', data.decode('utf-8','replace').replace('\r','').strip()):
        lines = part.splitlines()
        if len(lines)>=3 and '-->' in lines[1]:
            yield 'subtitle '+lines[1][:60], '\n'.join(lines[2:])


def _frame(path, info, at, edge):
    from PIL import Image
    data = _run('ffmpeg',path,['-map','0:'+str(info['stream']),'-an','-sn','-frames:v','1',
        '-vf',f'scale=w=min({edge}\\,iw):h=min({edge}\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1',
        '-c:v','mjpeg','-threads','1','-q:v','3','-f','image2pipe','pipe:1'],seek=at,limit=4_000_000)
    if not data:
        return None
    with Image.open(io.BytesIO(data)) as image:
        return image.convert('RGB')


def stamp(seconds):
    ms = round(seconds*1000)
    return f'{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02}.{ms%1000:03}'


def view(path, region, at_seconds, start_seconds, end_seconds, render):
    from PIL import Image, ImageDraw, ImageFont, ImageOps
    info = probe(path)
    duration = info['duration_seconds']
    for t in (at_seconds,start_seconds,end_seconds):
        if t is not None and (type(t) not in (int,float) or not math.isfinite(t) or t<0 or t>duration):
            raise ValueError('视频秒数超出范围。')
    if at_seconds is not None:
        if start_seconds is not None or end_seconds is not None or at_seconds>=duration:
            raise ValueError('单帧时间必须小于时长，不能同时指定时间段。')
        frame = _frame(path,info,at_seconds,2560 if region else 1568)
        if frame is None:
            raise ValueError('此时间点没有可用画面，请稍微提前。')
        return dict(**render(frame,region),sample_seconds=[at_seconds],video=info,
                    note='One frame near the requested time, no audio.')
    if region:
        raise ValueError('视频局部放大请同时指定 at_seconds。')
    start = start_seconds or 0
    end = duration if end_seconds is None else end_seconds
    if end<=start:
        raise ValueError('视频结束时间应晚于开始时间。')
    portrait = info['height']>info['width']
    cols,rows,w,h = (3,2,270,416) if portrait else (3,2,400,225)
    canvas = Image.new('RGB',(cols*w,rows*(h+28)),(19,22,26))
    draw = ImageDraw.Draw(canvas)
    font = ImageFont.load_default(size=17)
    samples=[]
    for i in range(cols*rows):
        ts = round(start+(end-start)*(i+.5)/6,3)
        frame = _frame(path,info,ts,max(w,h))
        x,y = i%cols*w,i//cols*(h+28)
        if frame is not None:
            frame = ImageOps.contain(frame,(w-2,h),Image.Resampling.LANCZOS)
            canvas.paste(frame,(x+(w-frame.width)//2,y+(h-frame.height)//2))
        samples.append(ts if frame is not None else None)
        draw.text((x+10,y+h+4),stamp(ts)+('  unavailable' if frame is None else ''),font=font,fill='#f4f6fa')
    if all(t is None for t in samples):
        raise ValueError('未取到可用画面，请指定更早的 at_seconds。')
    return dict(**render(canvas),sample_seconds=samples,video=info,
                note='Requested times, left to right, then next row. These samples can miss events. No audio.')
