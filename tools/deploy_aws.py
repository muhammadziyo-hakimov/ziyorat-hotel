"""Publish the DEMO of the hotel site to the AWS Lightsail server, next to the game that already runs there.

    aws login                     # once, when the sign-in has expired
    python tools/deploy_aws.py    # https://hotel.<server ip>.sslip.io

Only files known to git are sent, so data/ (bookings, passwords, passports) can never leave this computer.
The server keeps its own demo database; publishing again does not reset it.
"""
import io
import json
import os
import pathlib
import re
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request

REGION, INSTANCE, STATIC_IP = 'ap-southeast-2', 'mahalla-maydoni', 'mahalla-maydoni-ip'
ROOT = pathlib.Path(__file__).resolve().parent.parent
SHIP = re.compile(r'(assets|en|uz|admin|server)/.+|[\w-]+\.html|favicon\.ico')
SSH_DIR = pathlib.Path(os.environ.get('SystemRoot', r'C:\Windows')) / 'System32' / 'OpenSSH'

# Shown on every page of this copy only, so nobody takes a test booking for a real one
DEMO = {'ru': 'Демо-версия: брони не настоящие', 'en': 'Demo version: bookings are not real', 'uz': 'Demo versiya: bronlar haqiqiy emas'}
BADGE = ('<style>.demo-tag{position:fixed;left:16px;bottom:16px;z-index:50;padding:7px 13px;border-radius:99px;background:#7a1f1f;color:#fff;'
         'font:600 13px/1.3 system-ui,sans-serif;pointer-events:none}@media(max-width:640px){.demo-tag{left:0;right:0;bottom:0;padding:0;border-radius:0;'
         'font-size:11px;line-height:22px;text-align:center}.mbar{left:0!important;right:0!important;bottom:22px!important;border-radius:18px 18px 0 0!important}}</style>'
         '<div class="demo-tag" role="note">%s</div></body>')

INSTALL = r'''set -euo pipefail
id ziyorat >/dev/null 2>&1 || sudo useradd --system --home-dir /var/lib/ziyorat --shell /usr/sbin/nologin ziyorat
sudo install -d -o ziyorat -g ziyorat -m 700 /var/lib/ziyorat
sudo install -d /opt/ziyorat /etc/caddy/sites
sudo tar -xzf /tmp/ziyorat.tgz -C /opt/ziyorat --no-same-owner && rm /tmp/ziyorat.tgz
sudo chown ziyorat:ziyorat /opt/ziyorat/assets/img   # managers upload room photos here
if ! sudo test -f /var/lib/ziyorat/demo.db; then
  sudo -u ziyorat env ZIYORAT_DB=/var/lib/ziyorat/demo.db PYTHONDONTWRITEBYTECODE=1 python3 /opt/ziyorat/server/manage.py seed-demo --demo-only
fi
sudo tee /etc/systemd/system/ziyorat.service >/dev/null <<'UNIT'
[Unit]
Description=Ziyorat hotel site (demo)
After=network.target
[Service]
User=ziyorat
Environment=ZIYORAT_DB=/var/lib/ziyorat/demo.db ZIYORAT_SECURE_COOKIE=1 ZIYORAT_QUIET=1 PYTHONDONTWRITEBYTECODE=1
ExecStart=/usr/bin/python3 /opt/ziyorat/server/app.py --port 8765
Restart=always
MemoryMax=300M
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/ziyorat /opt/ziyorat/assets/img
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable --quiet ziyorat
sudo systemctl restart ziyorat
for i in $(seq 1 20); do curl -fsS -o /dev/null http://127.0.0.1:8765/ 2>/dev/null && break; sleep 1; done
curl -fsS -o /dev/null http://127.0.0.1:8765/ && echo 'hotel site answers on the server'
# HTTPS address. Caddy also serves the game, so it is touched only when something changed and only after a check.
cat > /tmp/ziyorat.caddy <<'CADDY'
@NAME@ {
	encode gzip
	header X-Robots-Tag "noindex, nofollow"
	reverse_proxy 127.0.0.1:8765
}
CADDY
if ! cmp -s /tmp/ziyorat.caddy /etc/caddy/sites/ziyorat.caddy || ! grep -q 'import /etc/caddy/sites/' /etc/caddy/Caddyfile; then
  sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-ziyorat
  sudo cp /tmp/ziyorat.caddy /etc/caddy/sites/ziyorat.caddy
  grep -q 'import /etc/caddy/sites/' /etc/caddy/Caddyfile || echo 'import /etc/caddy/sites/*.caddy' | sudo tee -a /etc/caddy/Caddyfile >/dev/null
  if sudo caddy validate --config /etc/caddy/Caddyfile >/tmp/caddy-check.txt 2>&1; then sudo systemctl reload caddy
  else sudo cp /etc/caddy/Caddyfile.before-ziyorat /etc/caddy/Caddyfile; sudo rm /etc/caddy/sites/ziyorat.caddy; cat /tmp/caddy-check.txt; exit 1; fi
fi
rm -f /tmp/ziyorat.caddy
'''


def aws(*args):
    return json.loads(subprocess.check_output(['aws', 'lightsail', *args, '--region', REGION, '--output', 'json']))


def demo_page(name, html):
    lang = name.split('/')[0] if name[:3] in ('en/', 'uz/') else 'ru'
    if html.count('</body>') != 1:
        raise SystemExit(f'{name}: no single </body> for the demo label')
    return html.replace('</body>', BADGE % DEMO[lang])


def pack(path):
    names = [n for n in subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT).decode().split('\0') if SHIP.fullmatch(n)]
    if any(n.startswith('data/') or n.endswith('.db') for n in names):
        raise SystemExit('private data in the package: stopped')
    with tarfile.open(path, 'w:gz', compresslevel=1) as tar:
        for n in names:
            data = (ROOT / n).read_bytes()
            if n.endswith('.html') and not n.startswith('admin/'):
                data = demo_page(n, data.decode('utf-8')).encode('utf-8')
            info = tarfile.TarInfo(n)
            info.size, info.mode, info.mtime = len(data), 0o644, int((ROOT / n).stat().st_mtime)
            tar.addfile(info, io.BytesIO(data))
    print(f'{len(names)} files, {os.path.getsize(path) / 1e6:.0f} MB', flush=True)


def main():
    ip = aws('get-static-ip', '--static-ip-name', STATIC_IP)['staticIp']['ipAddress']
    name = f"hotel.{ip.replace('.', '-')}.sslip.io"
    me = urllib.request.urlopen('https://checkip.amazonaws.com', timeout=20).read().decode().strip()
    if not re.fullmatch(r'\d+(\.\d+){3}', me):
        raise SystemExit('could not read this computer\'s public IP')
    aws('put-instance-public-ports', '--instance-name', INSTANCE, '--port-infos',  # SSH from this computer only
        'fromPort=80,toPort=80,protocol=tcp,cidrs=0.0.0.0/0,ipv6Cidrs=::/0', 'fromPort=443,toPort=443,protocol=tcp,cidrs=0.0.0.0/0,ipv6Cidrs=::/0',
        f'fromPort=22,toPort=22,protocol=tcp,cidrs={me}/32')
    access = aws('get-instance-access-details', '--instance-name', INSTANCE, '--protocol', 'ssh')['accessDetails']
    key = pathlib.Path.home() / '.ssh' / 'ziyorat_lightsail'  # temporary: Lightsail lets it expire
    key.write_text(access['privateKey'], newline='\n')
    pathlib.Path(f'{key}-cert.pub').write_text(access['certKey'] + '\n', newline='\n')
    subprocess.run(['icacls', str(key), '/inheritance:r', '/grant:r', os.environ['USERNAME'] + ':F'], check=True, stdout=subprocess.DEVNULL)
    opts = ['-i', str(key), '-o', f'CertificateFile={key}-cert.pub', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'BatchMode=yes']

    def ssh(script, **kw):
        return subprocess.run([str(SSH_DIR / 'ssh.exe'), *opts, f'ubuntu@{ip}', 'bash -s'], input=script.encode(), check=True, **kw)

    subprocess.run([sys.executable, str(ROOT / 'tools' / 'build.py')], check=True, stdout=subprocess.DEVNULL)
    with tempfile.TemporaryDirectory() as tmp:
        pack(os.path.join(tmp, 'ziyorat.tgz'))
        t = time.time()
        subprocess.run([str(SSH_DIR / 'scp.exe'), '-q', *opts, 'ziyorat.tgz', f'ubuntu@{ip}:/tmp/ziyorat.tgz'], cwd=tmp, check=True)
        print(f'uploaded in {time.time() - t:.0f} s', flush=True)
    ssh(INSTALL.replace('@NAME@', name))
    creds = ssh('sudo cat /var/lib/ziyorat/demo-credentials.txt', stdout=subprocess.PIPE).stdout
    (ROOT / 'data' / 'server-demo-credentials.txt').write_bytes(creds)  # data/ is never published
    for _ in range(30):  # the first time, the HTTPS certificate takes a moment
        try:
            if urllib.request.urlopen(f'https://{name}/', timeout=15).status == 200:
                print(f'Live: https://{name}   staff passwords: data/server-demo-credentials.txt')
                return
        except OSError:
            time.sleep(3)
    raise SystemExit(f'the server runs, but https://{name} does not answer yet')


if __name__ == '__main__':
    main()
