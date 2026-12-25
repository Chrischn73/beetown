"""Abfuellprotokoll: Klebefeld fuer das MHD-Etikett, zwei Zeilen weniger (v2.9.79)."""
import re

from test_v2965 import _js, braucht_node
from test_v2970 import BAUSTEINE, HILFEN


@braucht_node
def test_mhd_klebefeld_statt_glasangabe_und_eimerdatum():
    for nur_tag in ("false", "true"):
        html = _js(BAUSTEINE, HILFEN + "return abfuellDruckHTML({lot:'ST 1',honeyType:'Sommertracht',date:'2025-06-12'},[],"
                   + nur_tag + ",'')")
        zeilen = re.findall(r"<tr><th>(.*?)</th><td>", html)
        assert zeilen[:3] == ["Losnummer", "Honigsorte", "MHD"]
        assert "Angabe auf dem Glas" not in html and "Datum auf dem Eimer" not in html
        assert '<th>MHD</th><td><div class="etikett">' in html
