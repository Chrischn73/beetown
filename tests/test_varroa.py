"""Varroa-Zaehlung (static/varroa.js) auf kuenstlichen Windelbildern.

Der Kern laeuft ohne Browser in Node; ohne Node werden die Tests uebersprungen.
Die Eichung an echten Fotos liegt ausserhalb des Repos (Varroa-Counter/).
"""
import json
import math
import os
import shutil
import subprocess

import pytest

PROJEKT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
B, H = 2000, 1500
SCHWARZ, ROTBRAUN = (35, 30, 30), (75, 36, 30)
pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="Node fehlt")

AUFRUF = """
const fs = require('fs'), V = require(process.argv[1]);
const b = fs.readFileSync(process.argv[2]);
const r = V.count(new Uint8ClampedArray(b.buffer, b.byteOffset, b.length), %d, %d);
process.stdout.write(JSON.stringify({total: r.total, noBoard: !!r.noBoard}));
""" % (B, H)


def windel(farbe=(200, 205, 205)):
    bild = bytearray(bytes((40, 45, 40, 255)) * (B * H))
    zeile = bytes((*farbe, 255)) * (B - 200)
    for y in range(100, H - 100):
        bild[(y * B + 100) * 4:(y * B + B - 100) * 4] = zeile
    return bild


def oval(bild, cx, cy, a=3.7, b=2.8, winkel=0.5, farbe=SCHWARZ):
    r = int(max(a, b)) + 2
    c, s = math.cos(winkel), math.sin(winkel)
    for y in range(cy - r, cy + r + 1):
        for x in range(cx - r, cx + r + 1):
            u, v = (x - cx) * c + (y - cy) * s, (y - cy) * c - (x - cx) * s
            if (u / a) ** 2 + (v / b) ** 2 <= 1:
                bild[(y * B + x) * 4:(y * B + x) * 4 + 3] = bytes(farbe)


def milben(bild, farbe=SCHWARZ):
    """24 einzelne Milben, weit auseinander."""
    for i in range(24):
        oval(bild, 250 + (i % 6) * 280, 250 + (i // 6) * 300, winkel=i * 0.4, farbe=farbe)
    return 24


def zaehle(bild, tmp_path):
    roh = tmp_path / "bild.rgba"
    roh.write_bytes(bild)
    aus = subprocess.run(["node", "-e", AUFRUF, os.path.join(PROJEKT, "static", "varroa.js"), str(roh)],
                         capture_output=True, check=True, timeout=60)
    return json.loads(aus.stdout)


def test_einzelne_milben(tmp_path):
    bild = windel()
    n = milben(bild)
    assert zaehle(bild, tmp_path) == {"total": n, "noBoard": False}


def test_rotbraune_milben_auf_gelber_windel(tmp_path):
    bild = windel((205, 195, 115))
    n = milben(bild, ROTBRAUN)
    assert zaehle(bild, tmp_path)["total"] == n


def test_dreiergruppe_zaehlt_drei(tmp_path):
    bild = windel()
    n = milben(bild)
    for dx, dy in ((0, 0), (6, 0), (3, 6)):
        oval(bild, 390 + dx, 400 + dy, a=3.4, b=3.2)
    assert zaehle(bild, tmp_path)["total"] == n + 3


def test_samenschale_zaehlt_nicht(tmp_path):
    bild = windel()
    n = milben(bild)
    oval(bild, 390, 400, a=17, b=7)
    assert zaehle(bild, tmp_path)["total"] == n


def test_ohne_windel_keine_zahl(tmp_path):
    # buntes Streifenmuster (wie ein Prospekt): keine grosse einheitliche Flaeche
    farben = [(200, 40, 40), (240, 240, 240), (30, 90, 200), (250, 210, 40)]
    zeile = b"".join(bytes((*farben[x // 80 % 4], 255)) for x in range(B))
    assert zaehle(bytearray(zeile * H), tmp_path) == {"total": 0, "noBoard": True}
