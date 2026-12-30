"""Clean up the phone photos: light denoise, sharpening, one warm colour grade. No upscaling.
Run from the site folder: python tools/enhance_photos.py"""
import os, subprocess
from PIL import Image, ImageOps
SRC, OUT = 'files', 'assets/img'
GRADE = ('hqdn3d=3:2.5:0:0,cas=0.5,eq=contrast=1.05:saturation=1.07:gamma=1.02,'
         'colorbalance=rm=0.02:gm=0.005:bm=-0.025:rh=0.015:bh=-0.015')
PHOTOS = {
    'building': 'photo_31_2026-11-30_03-14-29', 'corridor': 'photo_1_2026-11-30_03-14-28',
    'bath-1': 'photo_10_2026-11-30_03-14-29', 'bath-2': 'photo_21_2026-11-30_03-14-29',
    'bath-3': 'photo_2_2026-11-30_03-14-28', 'bath-4': 'photo_15_2026-11-30_03-14-29',
    'bath-5': 'photo_14_2026-11-30_03-14-29', 'bath-6': 'photo_3_2026-11-30_03-14-28',
    'mirror-1': 'photo_29_2026-11-30_03-14-29', 'mirror-2': 'photo_30_2026-11-30_03-14-29',
    'twin-1': 'photo_27_2026-11-30_03-14-29', 'twin-2': 'photo_28_2026-11-30_03-14-29',
    'king-1': 'photo_23_2026-11-30_03-14-29', 'king-2': 'photo_22_2026-11-30_03-14-29',
    'king-3': 'photo_5_2026-11-30_03-14-28', 'king-4': 'photo_4_2026-11-30_03-14-28',
    'king-5': 'photo_17_2026-11-30_03-14-29', 'king-6': 'photo_16_2026-11-30_03-14-29',
    'king-7': 'photo_19_2026-11-30_03-14-29', 'king-8': 'photo_24_2026-11-30_03-14-29',
    'desk': 'photo_26_2026-11-30_03-14-29', 'room-wide': 'photo_25_2026-11-30_03-14-29',
    'room-grey': 'photo_20_2026-11-30_03-14-29',
    'suite-1': 'photo_11_2026-11-30_03-14-29', 'suite-2': 'photo_12_2026-11-30_03-14-29',
    'suite-3': 'photo_13_2026-11-30_03-14-29', 'suite-5': 'photo_9_2026-11-30_03-14-28',
    'suite-6': 'photo_8_2026-11-30_03-14-28', 'suite-7': 'photo_7_2026-11-30_03-14-28',
    'suite-8': 'photo_6_2026-11-30_03-14-28',
    'breakfast-1': 'photo_32_2026-11-30_03-14-29', 'breakfast-2': 'photo_33_2026-11-30_03-14-29',
    'romance-1': 'photo_1_2026-11-30_03-38-05', 'romance-2': 'photo_2_2026-11-30_03-38-05',
    'romance-3': 'photo_3_2026-11-30_03-38-05', 'romance-4': 'photo_4_2026-11-30_03-38-05',
}
for name, src in PHOTOS.items():
    tmp = f'{OUT}/_{name}.png'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', f'{SRC}/{src}.jpg', '-vf', GRADE, tmp], check=True)
    im = ImageOps.exif_transpose(Image.open(tmp)).convert('RGB')
    big = im.copy(); big.thumbnail((1400, 1400), Image.LANCZOS)
    big.save(f'{OUT}/{name}.webp', 'WEBP', quality=84, method=6)
    small = im.copy(); small.thumbnail((640, 2000), Image.LANCZOS)
    small.save(f'{OUT}/{name}-s.webp', 'WEBP', quality=80, method=6)
    os.remove(tmp)
print('enhanced', len(PHOTOS))
