"""Builds the home-page hero montage from the two 4K spa videos.
Usage: python tools/make_hero.py desktop|mobile   (run from the site folder)
Writes assets/video/hero-<mode>.mp4 and prints scene start times for the caption sync."""
import subprocess, sys
mode = sys.argv[1]
SPA1, SPA2 = 'files/spa.mp4', 'files/spa 2.mp4'
# (file, start, duration, slow factor, desktop crop y as fraction of height, scene key)
SHOTS = [
    (SPA2, 7.80, 2.40, 1, 0.32, 'hammam'),
    (SPA2, 3.00, 2.45, 1, 0.30, 'pool'),
    (SPA1, 4.80, 1.15, 2, 0.33, 'sauna'),
    (SPA1, 4.02, 0.70, 2, 0.38, 'pool'),
    (SPA1, 9.30, 0.95, 2, 0.44, 'massage'),
    (SPA1, 1.30, 1.15, 2, 0.36, 'spa'),
]
FADE = 0.6
W, H = (1920, 1080) if mode == 'desktop' else (900, 1600)
args, chains = ['ffmpeg', '-v', 'error', '-y'], []
for i, (f, ss, dur, slow, y, _) in enumerate(SHOTS):
    args += ['-ss', str(ss), '-t', str(dur), '-i', f]
    if mode == 'desktop':
        crop = f'crop=2160:1215:0:{int(3840 * y)}'
    else:  # spa 2 carries a yellow watermark in the bottom fifth: keep the top 80%
        crop = 'crop=1728:3072:216:0' if f == SPA2 else 'null'
    chains.append(f'[{i}:v]{crop},scale={W}:{H}:flags=lanczos,setpts={slow}*(PTS-STARTPTS),fps=30,'
                  f'eq=saturation=1.04:contrast=1.03,settb=AVTB,setsar=1,format=yuv420p[v{i}]')
lens = [d * s for (_, _, d, s, _, _) in SHOTS]
prev, t, starts = 'v0', lens[0], [0.0]
for i in range(1, len(SHOTS)):
    off = t - FADE
    starts.append(round(off, 2))
    chains.append(f'[{prev}][v{i}]xfade=transition=fade:duration={FADE}:offset={off:.3f}[x{i}]')
    prev, t = f'x{i}', off + lens[i]
master = f'assets/video/_hero-{mode}-master.mkv'  # near-lossless intermediate, not shipped
args += ['-filter_complex', ';'.join(chains), '-map', f'[{prev}]', '-an', '-c:v', 'libx264',
         '-preset', 'fast', '-crf', '12', '-pix_fmt', 'yuv420p', master]
subprocess.run(args, check=True)
enc = ['ffmpeg', '-v', 'error', '-y', '-i', master, '-an', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']
# AV1 first choice (Chrome, Edge, Firefox, new Safari); H.264 fallback for everything else
subprocess.run(enc + ['-c:v', 'libsvtav1', '-preset', '5', '-crf', '40' if mode == 'desktop' else '42',
                      '-g', '60', f'assets/video/hero-{mode}-av1.mp4'], check=True)
subprocess.run(enc + ['-c:v', 'libx264', '-preset', 'slow', '-crf', '28' if mode == 'desktop' else '29',
                      '-tune', 'film', f'assets/video/hero-{mode}.mp4'], check=True)
import os; os.remove(master)
print(mode, 'total', round(t, 2), 'scenes', list(zip(starts, [s[5] for s in SHOTS])))
