"""Builds the static site: 9 pages x 3 languages.

Run from anywhere:  python tools/build.py

Template syntax (src/layout.html, src/partials/*.html, src/pages/*.html):
  [[ Русский || English || Oʻzbek ]]   one text in three languages (RU is the main language)
  {{root}}        relative path to the site root ('' or '../')
  {{lang}}        ru | en | uz
  {{page}}        current file name, e.g. spa.html
  {{cur:spa.html}}  -> ' aria-current="page"' on the current page
  {{href:en}}     link to the current page in another language
  {{> name}}      include src/partials/name.html
  {{title}} {{desc}} {{body}} {{content}} {{year}}  layout variables
Pages start with front matter lines (title: / desc: / body: / optional script: file.js) ended by a line '---'.
The build stops with an error if a translation is missing or a local file link is broken.
"""
import datetime, hashlib, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'src')
SITE = 'https://ziyorathotel.uz/'  # used only for canonical/hreflang tags; change if the domain differs
LANGS = {'ru': '', 'en': 'en/', 'uz': 'uz/'}
IDX = {'ru': 0, 'en': 1, 'uz': 2}
PAGES = ['index', 'rooms', 'spa', 'pools', 'dining', 'conference', 'gym', 'gallery', 'contacts', 'book-room', 'book-spa', 'my-booking']


def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def include(text, depth=0):
    def rep(m):
        return include(read(os.path.join(SRC, 'partials', m.group(1) + '.html')), depth + 1)
    if depth > 5:
        raise SystemExit('partials nested too deep')
    return re.sub(r'\{\{>\s*([\w-]+)\s*\}\}', rep, text)


def translate(text, lang, where):
    def rep(m):
        parts = m.group(1).split('||')
        if len(parts) != 3:
            raise SystemExit(f'{where}: translation needs exactly 3 parts:\n  [[{m.group(1)[:160]}]]')
        val = parts[IDX[lang]].strip()
        if not val:
            raise SystemExit(f'{where}: empty {lang} text in [[{m.group(1)[:120]}]]')
        return val
    return re.sub(r'\[\[(.*?)\]\]', rep, text, flags=re.S)


def href(page_file, from_lang, to_lang):
    up = '../' if LANGS[from_lang] else ''
    return up + LANGS[to_lang] + page_file


ASSET_RE = re.compile(r'\b(?:src|href|poster|data-src|data-poster|data-full|data-img)="([^"#?]+)')


# Our own CSS and JS get ?v=<content hash>: browsers may keep them for an hour, so a changed file needs a new address.
VER_RE = re.compile(r'((?:\.\./)?assets/(?:css|js)/[\w.-]+\.(?:css|js))(?:\?v=\w+)?"')


def versioned(html):
    def add(m):
        with open(os.path.join(ROOT, m.group(1).replace('../', '')), 'rb') as f:
            return m.group(1) + '?v=' + hashlib.md5(f.read()).hexdigest()[:10] + '"'
    return VER_RE.sub(add, html)


# Arch photos exist in two widths: the browser takes the one its screen needs. Lazy photos use their real frame width
# (sizes="auto"; browsers without it use the rest of the list); a small frame that loads at once needs its own sizes="…".
PORTRAIT_RE = re.compile(r'<img src="((?:\.\./)?assets/img/[\w-]+)-p\.webp"([^>]*)>')


def two_widths(html):
    def rep(m):
        base, rest = m.groups()
        auto = 'auto, ' if 'loading="lazy"' in rest else ''
        sizes = '' if ' sizes="' in rest else f' sizes="{auto}(max-width: 900px) 90vw, 42vw"'
        return f'<img src="{base}-p.webp" srcset="{base}-ps.webp 600w, {base}-p.webp 1200w"{sizes}{rest}>'
    return PORTRAIT_RE.sub(rep, html)


# Russian headings: a short word (с, в, и, на…) never hangs alone at the end of a line
HEADING_RE = re.compile(r'<h[1-3][ >].*?</h[1-3]>', re.S)
SHORT_RE = re.compile(r'(?<![\w<&/-])(в|во|с|со|к|ко|о|об|и|а|у|на|по|из|от|до|за|не|для|или) (?=[\w«])', re.I)


def keep_short_words(html):
    return HEADING_RE.sub(lambda m: SHORT_RE.sub('\\1\u00a0', m.group(0)), html)


def check_links(html, out_path):
    base = os.path.dirname(out_path)
    missing = []
    for m in ASSET_RE.finditer(html):
        url = m.group(1)
        if re.match(r'^(https?:|mailto:|tel:|data:|//)', url) or url.endswith('/'):
            continue
        p = os.path.normpath(os.path.join(base, url))
        if 'data-src="' in m.group(0) and '/video/' in url:   # videos: base name -> -av1.mp4 + .mp4
            for suf in ('-av1.mp4', '.mp4'):
                if not os.path.exists(p + suf):
                    missing.append(url + suf)
        elif not os.path.exists(p):
            missing.append(url)
    return missing


def build():
    layout = include(read(os.path.join(SRC, 'layout.html')))
    year = str(datetime.date.today().year)
    written, problems, pending = 0, [], []
    dev = '--dev' in sys.argv  # while pages are being written: skip missing templates and page links
    for name in PAGES:
        if dev and not os.path.exists(os.path.join(SRC, 'pages', name + '.html')):
            continue
        raw = read(os.path.join(SRC, 'pages', name + '.html'))
        head, sep, body = raw.partition('\n---\n')
        if not sep:
            raise SystemExit(f'{name}.html: front matter must end with a line ---')
        meta = dict(line.split(':', 1) for line in head.strip().splitlines())
        meta = {k.strip(): v.strip() for k, v in meta.items()}
        page_file = name + '.html'
        for lang, prefix in LANGS.items():
            html = layout.replace('{{content}}', include(body))
            for k in ('title', 'desc', 'body'):
                html = html.replace('{{' + k + '}}', meta.get(k, ''))
            extra = meta.get('script')  # a page's own script, e.g. the booking forms
            html = html.replace('{{script}}', f'<script src="{{{{root}}}}assets/js/{extra}" defer></script>' if extra else '')
            html = translate(html, lang, page_file)
            html = html.replace('{{root}}', '../' if prefix else '')
            html = html.replace('{{lang}}', lang).replace('{{page}}', page_file).replace('{{year}}', year)
            html = html.replace('{{site}}', SITE).replace('{{path}}', prefix + ('' if name == 'index' else page_file))
            html = re.sub(r'\{\{cur:([\w.-]+)\}\}', lambda m: ' aria-current="page"' if m.group(1) == page_file else '', html)
            html = re.sub(r'\{\{href:(\w+)\}\}', lambda m: href(page_file, lang, m.group(1)), html)
            for token in ('[[', ']]', '{{', '}}', '||'):
                if token in html:
                    i = html.index(token)
                    raise SystemExit(f'{lang}/{page_file}: leftover "{token}" near: {html[max(0, i - 80):i + 80]!r}')
            for bad in ('000 000', '__:__', '__ м', ': __ ', '__ – __'):
                if bad in html:
                    raise SystemExit(f'{lang}/{page_file}: placeholder "{bad}" must not be published')
            html = two_widths(versioned(html))
            if lang == 'ru':
                html = keep_short_words(html)
            out = os.path.join(ROOT, prefix, page_file)
            os.makedirs(os.path.dirname(out), exist_ok=True)
            with open(out, 'w', encoding='utf-8', newline='\n') as f:
                f.write(html)
            pending.append((lang, page_file, html, out))
            written += 1
    # the staff panel page is hand-written: refresh its versions too
    admin = os.path.join(ROOT, 'admin', 'index.html')
    with open(admin, encoding='utf-8') as f:
        a_old = f.read()
    a_new = versioned(a_old)
    if a_new != a_old:
        with open(admin, 'w', encoding='utf-8', newline='\n') as f:
            f.write(a_new)
    # check links only once every page exists
    for lang, page_file, html, out in pending:
        problems += [f'{lang}/{page_file}: missing {m}' for m in check_links(html, out)]
    if dev:
        problems = [p for p in problems if not p.endswith('.html')]
    if problems:
        raise SystemExit('Broken local links:\n  ' + '\n  '.join(sorted(set(problems))))
    print(f'built {written} pages ({len(PAGES)} pages x {len(LANGS)} languages), all links OK')


if __name__ == '__main__':
    # self-check of the translation splitter
    assert translate('a [[x || y || z]] b', 'en', 't') == 'a y b'
    assert href('spa.html', 'en', 'ru') == '../spa.html' and href('spa.html', 'ru', 'uz') == 'uz/spa.html'
    build()
    sys.exit(0)
