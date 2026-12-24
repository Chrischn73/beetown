"""Etiketten-PDF und Druckknopf (v2.9.69)."""
import json
import os
import re
import urllib.parse

from conftest import PROJEKT
from test_v2965 import _js, braucht_node

ZEILEN = ["Sommertracht flüssig aus", "Petersfehn II / Deutschland", "MHD 23.12.2028"]


def _pdf(app, z):
    return app.request("GET", "/api/etiketten.pdf?" + urllib.parse.urlencode(dict(zip(("z1", "z2", "z3"), z))))


def test_bogen_hat_135_etiketten_im_raster(app):
    status, pdf, kopf = _pdf(app, ZEILEN)
    assert (status, kopf["Content-Type"]) == (200, "application/pdf") and pdf.startswith(b"%PDF-")
    for z in ZEILEN:
        assert pdf.count(z.encode("cp1252").hex().encode()) == 135
    y = sorted({float(m) for m in re.findall(rb"1 0 0 1 [\d.]+ ([\d.]+) Tm", pdf)}, reverse=True)
    assert len(y) == 81 and abs((y[0] - y[78]) * 25.4 / 72 - 260) < 0.02      # 26 Reihen zu 10 mm, kein Aufsummieren
    # Verzeichnis im PDF stimmt, sonst meldet der Betrachter eine beschaedigte Datei
    xref = int(re.search(rb"startxref\n(\d+)", pdf)[1])
    for nr, stelle in enumerate(re.findall(rb"(\d{10}) 00000 n", pdf[xref:]), 1):
        assert pdf[int(stelle):].startswith(b"%d 0 obj" % nr)


def test_zu_langer_text_wird_kleiner_und_falsches_abgelehnt(app):
    pdf = _pdf(app, ["W" * 40, "Ort (a) \\ / Deutschland", "MHD 1"])[1]
    assert float(re.search(rb"/F1 ([\d.]+) Tf", pdf)[1]) < 3
    for falsch in (["a", "", "c"], ["a", "b", "x" * 61], ["a", "\u4e2d", "c"], ["a", "b\nc", "d"]):
        assert _pdf(app, falsch)[0] == 400, falsch


@braucht_node
def test_text_und_datum():
    assert _js(["etikettSorte"], "return ['Sommertracht','Sommertracht Flüssig','Raps','Waldhonig'].map(etikettSorte)") == [
        "Sommertracht Honig aus", "Sommertracht flüssig aus", "Raps Honig aus", "Waldhonig aus"]
    assert _js(["plusMonate"], """return [['2026-12-23',12],['2026-12-23',18],['2026-12-23',24],['2026-08-31',18],['2028-02-29',12]]
        .map(a=>plusMonate(...a))""") == ["2027-12-23", "2028-06-23", "2028-12-23", "2028-02-29", "2029-02-28"]


def test_jede_druckseite_hat_den_knopf():
    with open(os.path.join(PROJEKT, "static", "app.js"), encoding="utf-8") as f:
        js = f.read()
    assert js.count("window.open('', '_blank')") == 1     # nur in druckeSeite()
    assert len(re.findall(r"^ +(?:if \(iphone\) )?druckeSeite\(", js, re.M)) == 8
    assert js.count("${DRUCK_FUSS}") == 8                 # dazu die Etiketten auf dem iPhone


@braucht_node
def test_iphone_bogen_steht_genau_wie_das_pdf(app):
    html = _js(["etikettDruckHTML"], "globalThis.esc=s=>s;globalThis.DRUCK_FUSS='';return etikettDruckHTML(%s,()=>10)" % json.dumps(ZEILEN))
    svg = [(float(x), float(y)) for x, y in re.findall(r'<text x="([\d.]+)" y="([\d.]+)"', html)]
    pdf = _pdf(app, ZEILEN)[1]
    y_pdf = sorted({round(297 - float(m) * 25.4 / 72, 1) for m in re.findall(rb"1 0 0 1 [\d.]+ ([\d.]+) Tm", pdf)})
    y_svg = sorted({y for _, y in svg})
    assert len(svg) == 405 and len(y_svg) == len(y_pdf) and all(abs(a - b) < 0.1 for a, b in zip(y_svg, y_pdf))
