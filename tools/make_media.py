"""Facility-page loop videos + high-res stills from the 4K spa footage.
Run from the site folder: python tools/make_media.py [videos|stills|posters|all] [one video name, e.g. v-pool]"""
import os, subprocess, sys
from PIL import Image
SPA1, SPA2, CONF = 'files/spa.mp4', 'files/spa 2.mp4', 'files/AQP_TWxth6FRER_x8tWmRLQxDRC9DHULFv7tq9vLMuu0Nz1Rjbb3IVGUSpLln89.mp4'
V, I = 'assets/video', 'assets/img'
TOP80 = 'crop=1728:3072:216:0'  # spa 2 has a yellow watermark in its bottom fifth

def run(a): subprocess.run(['ffmpeg', '-v', 'error', '-y'] + a, check=True)

# name: (file, start, duration, slow, crop, size, pingpong)
LOOPS = {
    'v-hammam':    (SPA2, 7.80, 2.40, 1, TOP80, '900:1600', True),
    'v-pool':      (SPA2, 2.80, 2.40, 1, TOP80, '900:1600', True),  # ends before the cut to the gym at ~5.4 s
    'v-poolnight': (SPA1, 4.02, 0.70, 2, 'null', '900:1600', True),
    'v-sauna':     (SPA1, 4.80, 1.15, 2, 'null', '900:1600', True),
    'v-massage':   (SPA1, 8.05, 1.15, 2, 'null', '900:1600', True),
    'v-gym':       (SPA1, 7.27, 0.70, 2, 'null', '900:1600', True),
    'v-vitamin':   (SPA1, 2.52, 1.45, 2, 'null', '900:1600', True),
    'v-reception': (SPA1, 1.30, 1.15, 2, 'null', '900:1600', True),
    'v-conference':(CONF, 1.50, 1.95, 1, 'hqdn3d=1.5:1.5:3:3,cas=0.45', '720:1280', True),
    'v-hands':     (CONF, 11.70, 4.30, 1, 'hqdn3d=1.5:1.5:3:3,cas=0.45', '720:1280', False),
}

def fps_of(f):
    r = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate', '-of', 'csv=p=0', f],
                       capture_output=True, text=True, check=True).stdout.strip()
    a, b = r.split('/')
    return float(a) / float(b)


def jumps(f, ss, dur, crop):
    """Frame indexes in [ss, ss+dur] where the picture changes completely (a cut between two shots)."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(ss), '-t', str(dur), '-i', f, '-vf', f'{crop},scale=32:32,format=gray',
                          '-f', 'rawvideo', '-'], capture_output=True, check=True).stdout
    fr = [raw[i:i + 1024] for i in range(0, len(raw) - 1023, 1024)]
    return [k for k in range(1, len(fr)) if sum(abs(x - y) for x, y in zip(fr[k], fr[k - 1])) / 1024 > 22]


def inside_one_shot(f, ss, dur, crop):
    """Move the start past a cut in the first 0.8 s and end before a cut in the last 0.8 s,
    so a loop never flashes a frame of the neighbouring scene."""
    fps, win = fps_of(f), min(0.6, dur / 2)
    head = jumps(f, ss, win, crop)
    if head:
        ss += head[-1] / fps + 0.02
        dur -= head[-1] / fps + 0.02
    tail_from = ss + dur - win
    tail = jumps(f, tail_from, win, crop)
    if tail:
        dur = tail_from + tail[0] / fps - 0.05 - ss
    return round(ss, 3), round(dur, 3)


def videos(only=None):
    for name, (f, ss, dur, slow, crop, size, pp) in LOOPS.items():
        if only and name != only:
            continue
        ss, dur = inside_one_shot(f, ss, dur, crop if crop.startswith('crop') else 'null')
        print(name, 'segment', ss, dur)
        base = f'{crop},scale={size}:flags=lanczos,setpts={slow}*(PTS-STARTPTS),fps=30,eq=saturation=1.04:contrast=1.03,format=yuv420p'
        vf = base + (',split[a][b];[b]reverse[r];[a][r]concat=n=2:v=1' if pp else '')
        master = f'{V}/_{name}.mkv'
        run(['-ss', str(ss), '-t', str(dur), '-i', f, '-filter_complex', f'[0:v]{vf}[o]', '-map', '[o]', '-an',
             '-c:v', 'libx264', '-preset', 'fast', '-crf', '12', master])
        common = ['-i', master, '-an', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']
        run(common + ['-c:v', 'libsvtav1', '-preset', '5', '-crf', '40', '-g', '60', f'{V}/{name}-av1.mp4'])
        run(common + ['-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-tune', 'film', f'{V}/{name}.mp4'])
        run(['-i', master, '-frames:v', '1', f'{V}/_{name}.png'])
        Image.open(f'{V}/_{name}.png').convert('RGB').save(f'{V}/{name}.webp', 'WEBP', quality=78, method=6)
        os.remove(master); os.remove(f'{V}/_{name}.png')
        print(name, os.path.getsize(f'{V}/{name}-av1.mp4') // 1024, 'KB av1')

# name: (file, time, crop, vertical?)  vertical -> 1200 px wide; wide -> 1920x1080 band crop at y fraction
STILLS = {
    'x-hammam':       (SPA2, 9.0, TOP80), 'x-hammam-2': (SPA1, 6.6, 'null'),
    'x-pool':         (SPA2, 4.2, TOP80), 'x-poolnight': (SPA1, 4.4, 'null'),
    'x-sauna':        (SPA1, 5.3, 'null'), 'x-massage': (SPA1, 8.6, 'null'), 'x-massage-2': (SPA1, 9.8, 'null'),
    'x-reception':    (SPA1, 1.9, 'null'), 'x-vitamin': (SPA1, 3.2, 'null'), 'x-fruit': (SPA2, 2.0, TOP80),
    'x-gym':          (SPA1, 7.6, 'null'), 'x-gym-people': (SPA2, 6.0, TOP80), 'x-welcome': (SPA2, 0.7, TOP80),
}
WIDE = {  # name: (file, time, y fraction)
    'w-hammam': (SPA2, 9.0, 0.32), 'w-poolnight': (SPA1, 4.4, 0.36), 'w-pool': (SPA2, 4.2, 0.30),
    'w-sauna': (SPA1, 5.3, 0.33), 'w-massage': (SPA1, 9.8, 0.44), 'w-reception': (SPA1, 1.9, 0.36),
    'w-gym': (SPA1, 7.6, 0.40), 'w-gym-people': (SPA2, 6.0, 0.40), 'w-welcome': (SPA2, 0.7, 0.30),
}

def save(png, out, w):
    im = Image.open(png).convert('RGB')
    a = im.copy(); a.thumbnail((w, 4000), Image.LANCZOS); a.save(f'{I}/{out}.webp', 'WEBP', quality=82, method=6)
    b = im.copy(); b.thumbnail((640, 4000), Image.LANCZOS); b.save(f'{I}/{out}-s.webp', 'WEBP', quality=78, method=6)
    os.remove(png)

def stills():
    for name, (f, t, crop) in STILLS.items():
        run(['-ss', str(t), '-i', f, '-frames:v', '1', '-vf', crop, f'{I}/_{name}.png']); save(f'{I}/_{name}.png', name, 1200)
    for name, (f, t, y) in WIDE.items():
        run(['-ss', str(t), '-i', f, '-frames:v', '1', '-vf', f'crop=2160:1215:0:{int(3840 * y)},scale=1920:1080:flags=lanczos', f'{I}/_{name}.png'])
        save(f'{I}/_{name}.png', name, 1920)
    print('stills', len(STILLS) + len(WIDE))

def posters():
    """Each poster = the first frame of its own video, so the still always matches the clip."""
    for name in LOOPS:
        run(['-i', f'{V}/{name}.mp4', '-frames:v', '1', f'{V}/_{name}.png'])
        Image.open(f'{V}/_{name}.png').convert('RGB').save(f'{V}/{name}.webp', 'WEBP', quality=78, method=6)
        os.remove(f'{V}/_{name}.png')
    print('posters', len(LOOPS))

what = sys.argv[1] if len(sys.argv) > 1 else 'all'
if what in ('videos', 'all'): videos(sys.argv[2] if len(sys.argv) > 2 else None)
if what in ('posters', 'all'): posters()
if what in ('stills', 'all'): stills()
