"""Abfuellprotokoll: Ort, Klebefeld fuer das MHD-Etikett, zwei Zeilen weniger (v2.9.79)."""
import re

from test_v2965 import _js, braucht_node
from test_v2967 import _los
from test_v2970 import BAUSTEINE, HILFEN


@braucht_node
def test_mhd_klebefeld_statt_glasangabe_und_eimerdatum():
    for nur_tag in ("false", "true"):
        html = _js(BAUSTEINE, HILFEN + "return abfuellDruckHTML({lot:'ST 1',honeyType:'Sommertracht',date:'2025-06-12'},[],"
                   + nur_tag + ",'')")
        zeilen = re.findall(r"<tr><th>(.*?)</th><td>", html)
        assert zeilen[:4] == ["Eimer-Kennung", "Honigsorte", "Herkunft", "Los / MHD"]
        assert "Angabe auf dem Glas" not in html and "Datum auf dem Eimer" not in html
        assert '<th>Los / MHD</th><td><div class="etikett">' in html
        assert "<th>Herkunft</th><td>&nbsp;</td>" in html      # ohne Angabe zum Eintragen von Hand


@braucht_node
def test_ort_steht_im_protokoll():
    assert "<th>Herkunft</th><td>Musterdorf</td>" in _js(BAUSTEINE, HILFEN + "return abfuellDruckHTML({lot:'ST 1',place:'Musterdorf'},[],false,'')")


def test_etikettendruck_setzt_nur_den_ort(app):
    lid = _los(app)
    vorher = app.get("/api/honey_lots")[0]
    app.put(f"/api/honey_lots/{lid}", {"place": "Musterdorf"})
    assert app.get("/api/honey_lots")[0] == {**vorher, "place": "Musterdorf"}
