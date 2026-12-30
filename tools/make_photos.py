"""New professional photos (folders next to the project) -> WebP files for the site.
Run from the site folder:  python tools/make_photos.py [name ...]

Each photo gets:  NAME.webp 1920 px wide (full screen, wide bands)   NAME-s.webp 640 px wide (gallery)
                  NAME-p.webp 1200x1600 and NAME-ps.webp 600x800: upright crops for the arch frames
Camera data (GPS etc.) is dropped. The originals are only read, never changed."""
import io, os, re, subprocess, sys
from multiprocessing import Pool
import numpy as np
from PIL import Image, ImageCms, ImageFilter, ImageOps

SRC, OUT = '..', 'assets/img'
C = '0I7A%d.JPG'
# name: (file, x centre of the upright crop, options)
#   z = height of the upright crop, y = its vertical centre, box = crop of the wide version (all as fractions)
#   mean = brightness to aim for (None: leave the light alone), t = second of a video frame
PHOTOS = {
    'dlx-1': ('Deluxe/' + C % 2342, .42, {}), 'dlx-2': ('Deluxe/' + C % 2348, .58, {}),
    'dlx-3': ('Deluxe/' + C % 2347, .38, {}), 'dlx-4': ('Deluxe/' + C % 2343, .70, {}),
    'dlx-bath': ('Deluxe/' + C % 2346, .64, {}), 'dlx-bath-2': ('Deluxe/' + C % 2344, .36, {}),
    'twn-1': ('Twin/' + C % 2355, .39, {}), 'twn-2': ('Twin/' + C % 2365, .38, {}),
    'twn-3': ('Twin/' + C % 2356, .68, {}), 'twn-4': ('Twin/' + C % 2366, .50, {}),
    'twn-bath': ('Twin/' + C % 2364, .45, {}), 'twn-bath-2': ('Twin/' + C % 2362, .52, {}),
    'lux-1': ('Lux/' + C % 2389, .41, {}), 'lux-2': ('Lux/' + C % 2376, .40, {}),
    'lux-3': ('Lux/' + C % 2390, .50, {}), 'lux-4': ('Lux/' + C % 2373, .35, {}),
    'lux-5': ('Lux/' + C % 2384, .42, {}), 'lux-6': ('Lux/' + C % 2374, .26, {}),
    'lux-bath': ('Lux/' + C % 2385, .50, {}),
    'apt-1': ('Appartament/' + C % 2308, .42, {}), 'apt-2': ('Appartament/' + C % 2314, .52, {}),
    'apt-3': ('Appartament/' + C % 2316, .45, {}), 'apt-4': ('Appartament/' + C % 2334, .60, {}),
    'apt-5': ('Appartament/' + C % 2326, .45, {}), 'apt-6': ('Appartament/' + C % 2335, .35, {}),
    'apt-7': ('Appartament/' + C % 2313, .60, {}), 'apt-bath': ('Appartament/' + C % 2305, .72, {'z': .86, 'y': .45}),
    'corridor-2': ('Appartament/' + C % 2339, .47, {}),
    'spa-hammam': ('Spa/Xamam.JPG', .42, {}), 'spa-sauna': ('Spa/Sauna.JPG', .40, {}),
    'spa-lounge': ('Spa/Spa zal.JPG', .62, {}), 'spa-bar': ('Spa/bar.JPG', .62, {}),
    'spa-pool': ('Spa/basseyn.JPG', .42, {}), 'spa-reception': ('Spa/reception.JPG', .42, {}),
    'spa-massage': ('Spa/mass room.JPG', .50, {}), 'spa-massage-2': ('Spa/mass room 2.JPG', .53, {}),
    'spa-massage-3': ('Spa/mass room 1.JPG', .72, {}),
    'spa-pool-2': ('Spa/Basseyn.MOV', .50, {'t': 5.2}), 'spa-pool-3': ('Spa/Basseyn.MOV', .50, {'t': 3.6}),
    'gym-1': ('Spa/sport zal 1.JPG', .82, {'z': .72, 'y': .62}), 'gym-2': ('Spa/sport zal.JPG', .60, {}),
    'conf-1': ('Konferens/' + C % 2493, .48, {}), 'conf-2': ('Konferens/' + C % 2485, .55, {}),
    'conf-3': ('Konferens/' + C % 2488, .74, {}),
    'res-hall': ('Restorant/' + C % 2479, .60, {}), 'res-hall-2': ('Restorant/' + C % 2474, .47, {}),
    'res-buffet': ('Restorant/' + C % 2467, .55, {}), 'res-buffet-2': ('Restorant/' + C % 2483, .45, {}),
    'res-bar': ('Restorant/' + C % 2292, .50, {}), 'lobby': ('Restorant/' + C % 2510, .62, {}),
    'fac-night': ('Fasad/' + C % 2456, .46, {'mean': None}), 'fac-day': ('Fasad/' + C % 2502, .52, {'mean': None}),
    'fac-door': ('Fasad/' + C % 2504, .50, {'box': (0, .05, .82, .87)}),
    'out-pool': ('Basseyn/IMG_9767.DNG', .52, {'mean': None}),
    'out-pool-2': ('Basseyn/IMG_9748.MP4', .55, {'t': 6.2, 'mean': None}),
    'out-pool-3': ('Basseyn/IMG_9748.MP4', .40, {'t': .6, 'mean': None}),
}


def load(rel, t=None):
    p = os.path.join(SRC, rel)
    if t is not None:
        png = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(t), '-i', p, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'],
                             capture_output=True, check=True).stdout
        return Image.open(io.BytesIO(png)).convert('RGB')
    if p.lower().endswith('.dng'):  # the phone stores a full-size JPEG inside the DNG
        raw, best = open(p, 'rb').read(), None
        for m in re.finditer(b'\xff\xd8\xff', raw):
            try:
                im = Image.open(io.BytesIO(raw[m.start():]))
                if best is None or im.width > best.width:
                    best = im
            except Exception:
                pass
        im = best
    else:
        im = Image.open(p)
    icc = im.info.get('icc_profile')
    im = ImageOps.exif_transpose(im).convert('RGB')
    if icc:
        im = ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(io.BytesIO(icc)), ImageCms.createProfile('sRGB'))
    return im


def grade(im, mean):
    """Lift dark corners and shadows a little and pull a colour cast half way to neutral."""
    if mean is None:
        return im
    a = np.asarray(im, np.float32) / 255
    h, w = a.shape[:2]
    y, x = np.ogrid[-1:1:h * 1j, -1:1:w * 1j]
    a = a * (1 + .30 * np.clip((x * x + y * y) / 2, 0, 1) ** 1.5)[..., None].astype(np.float32)
    avg = a.reshape(-1, 3).mean(0)
    if avg[2] > avg[0]:  # only the bluish bathrooms; warm light stays warm
        a = a * (1 + .6 * (avg.mean() / avg - 1))
    a = np.clip(a, 0, 1)
    m = float(a.mean())
    if m < mean:
        a = a ** max(.70, np.log(mean) / np.log(m))
    return Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8))


def save(im, w, h, name, q):
    im = im.resize((w, h), Image.LANCZOS).filter(ImageFilter.UnsharpMask(.8, 60, 2))
    im.save(f'{OUT}/{name}.webp', 'WEBP', quality=q, method=6)


def make(name):
    rel, cx, o = PHOTOS[name]
    im = load(rel, o.get('t'))
    im.thumbnail((3600, 3600), Image.LANCZOS)
    im = grade(im, o.get('mean', .46))
    W, H = im.size
    b = o.get('box', (0, 0, 1, 1))
    wide = im.crop((int(b[0] * W), int(b[1] * H), int(b[2] * W), int(b[3] * H)))
    big = min(1920 if W > H else 1080, wide.width)
    save(wide, big, round(big * wide.height / wide.width), name, 80)
    save(wide, 640, round(640 * wide.height / wide.width), name + '-s', 78)
    ch = H * o.get('z', 1)
    cw = ch * 3 / 4
    if cw > W:
        cw, ch = W, W * 4 / 3
    x0 = min(max(cx * W - cw / 2, 0), W - cw)
    y0 = min(max(o.get('y', .5) * H - ch / 2, 0), H - ch)
    up = im.crop((round(x0), round(y0), round(x0 + cw), round(y0 + ch)))
    pw = min(1200, up.width)
    save(up, pw, round(pw * 4 / 3), name + '-p', 80)
    save(up, 600, 800, name + '-ps', 78)
    if name == 'fac-night':  # picture shown when a link is shared (1200x630)
        c = im.crop((0, int(.06 * H), W, int(.06 * H + W * 630 / 1200))).resize((1200, 630), Image.LANCZOS)
        c.save(f'{OUT}/share.jpg', 'JPEG', quality=86)
    return name, [os.path.getsize(f'{OUT}/{name}{s}.webp') // 1024 for s in ('', '-s', '-p', '-ps')]


if __name__ == '__main__':
    todo = sys.argv[1:] or list(PHOTOS)
    with Pool(min(10, os.cpu_count())) as pool:
        total = 0
        for n, kb in pool.imap(make, todo):
            total += sum(kb)
            print(n, kb, 'KB')
    print(len(todo), 'photos,', total // 1024, 'MB')
