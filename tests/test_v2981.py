"""Abfuellprotokoll mit 5 % groesserer Schrift, Klebefelder unveraendert (v2.9.81)."""
import re

from test_v2965 import _js, braucht_node
from test_v2970 import BAUSTEINE, HILFEN


@braucht_node
def test_schrift_groesser_felder_gleich():
    for iphone, faktor in (("false", 1), ("true", .75)):
        html = _js(BAUSTEINE + ["dreiViertel"], HILFEN + f"globalThis.istIPhone=()=>{iphone};return abfuellDruckHTML({{lot:'ST 1'}},[],false,'')")
        css = html[html.rindex("body{font-family"):]        # auf dem iPhone gilt die letzte, verkleinerte Fassung
        groessen = [float(n) for n in re.findall(r"font-size:([\d.]+)px", css)]
        assert groessen[:3] == [round(n * 1.05 * faktor, 3) for n in (11, 18, 13)]
        assert f"width:{10.5 * faktor:g}cm;min-height:{10.5 * faktor:g}cm" in css
        assert f"width:{round(3.4 * faktor, 3):g}cm;height:{round(1.2 * faktor, 3):g}cm" in css
