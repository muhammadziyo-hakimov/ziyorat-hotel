"""Tile screenshots into one image: python tools/sheet.py <dir> <out.jpg> [cols] [width]"""
import glob, sys
from PIL import Image
d, out = sys.argv[1], sys.argv[2]
cols = int(sys.argv[3]) if len(sys.argv) > 3 else 2
w = int(sys.argv[4]) if len(sys.argv) > 4 else 720
files = sorted(glob.glob(d + '/shot-*.jpg'), key=lambda f: int(f.rsplit('-', 1)[1].split('.')[0]))
ims = [Image.open(f) for f in files]
ims = [im.resize((w, int(im.height * w / im.width))) for im in ims]
h = max(im.height for im in ims)
rows = (len(ims) + cols - 1) // cols
s = Image.new('RGB', (cols * w + (cols - 1) * 8, rows * h + (rows - 1) * 8), 'white')
for i, im in enumerate(ims):
    s.paste(im, ((i % cols) * (w + 8), (i // cols) * (h + 8)))
s.save(out, quality=80)
