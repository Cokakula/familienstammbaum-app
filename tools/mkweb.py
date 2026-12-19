"""Webversion aus der Google-Oberfläche bauen: gleiche Datei plus die Kopfzeilen der Webseite.

Aufruf aus dem Hauptordner des Projekts:
    python3 tools/mkweb.py <Ordner mit dem Stand von gh-pages>
Schreibt dort index.html und gibt dem Service Worker (sw.js) eine neue Fassung,
damit die Geräte die Seite neu holen. Alle anderen Dateien bleiben, wie sie sind.
"""
import hashlib
import io
import os
import re
import sys

SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'google', 'Index.html')
OUT = sys.argv[1] if len(sys.argv) > 1 else 'web'
HEAD = """<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="manifest.webmanifest">
<meta name="theme-color" content="#2B5A4C">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Stammbaum">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="referrer" content="no-referrer">
"""

s = io.open(SRC, encoding='utf8').read()
assert '<link rel="manifest"' not in s
a = '</style>\n'
i = s.index(a) + len(a)
j = s.index('</head>', i)          # die Kopfzeilen stehen nach dem Stil-Block, vor </head>
out = s[:j] + HEAD + s[j:]
io.open(os.path.join(OUT, 'index.html'), 'w', encoding='utf8').write(out)

swp = os.path.join(OUT, 'sw.js')
sw = io.open(swp, encoding='utf8').read()
v = hashlib.sha256(out.encode()).hexdigest()[:12]
sw2 = re.sub(r"^const C = 'fs-[0-9a-f]+';", "const C = 'fs-%s';" % v, sw, count=1, flags=re.M)
io.open(swp, 'w', encoding='utf8').write(sw2)
print(os.path.join(OUT, 'index.html'), len(out), 'sw', v)
