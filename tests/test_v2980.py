"""Reinigung: Eimer ohne Vorher, vier Haken zum Abschluss je Eimer (v2.9.80)."""
import json
import re

from test_v2965 import _js, braucht_node
from test_v2970 import ALLE, _druck

NAMEN = ["Letzte Abfüllung", "Abfüller/Eimer gereinigt", "Melitherm gereinigt", "Spüle gereinigt"]


@braucht_node
def test_abschluss_im_protokoll():
    for an, soll in ((None, ["", "", "", ""]), (["letzte", "spuele"], ["✓", "", "", "✓"])):
        html = _druck(json.dumps({"2026-12-24": ALLE, **({"abschluss": an} if an else {})}), ["2026-12-23", "2026-12-24"])
        block = re.search(r'<div class="abschluss">(.*?)</div>', html)[1]
        assert re.findall(r'<span><span class="kasten m">(.*?)</span> (.*?)</span>', block) == list(zip(soll, NAMEN))
        assert html.count('class="abschluss"') == 1


@braucht_node
def test_app_eimer_ohne_vorher_und_abschluss():
    r = _js(["REINIGUNG", "ABSCHLUSS", "reinigungLesen", "reinigungHTML", "abschlussHTML"],
            "globalThis.esc=x=>x; const l={cleaning:'{\"abschluss\":[\"melitherm\"]}'}; return [reinigungHTML(l,'T'), abschlussHTML(l)]")
    assert re.findall(r'data-rein="(.*?)"', r[0]) == ["glaeserVor", "glaeserNach", "abfuellerVor", "abfuellerNach", "eimerNach"]
    assert re.findall(r'data-rein="(.*?)" data-tag="abschluss" (checked)?', r[1]) == [
        ("letzte", ""), ("geraet", ""), ("melitherm", "checked"), ("spuele", "")]
