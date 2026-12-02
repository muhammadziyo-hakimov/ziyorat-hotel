"""Local preview with the booking system and the demo database: python tools/serve.py -> http://127.0.0.1:8765
(the old file-only server is gone: the site now needs server/app.py for bookings and opening hours)."""
import os, subprocess, sys
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.exit(subprocess.call([sys.executable, os.path.join(root, 'server', 'app.py'), '--db', os.path.join(root, 'data', 'demo.db')] + sys.argv[1:]))
