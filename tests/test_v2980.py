"""Reinigung: Eimer ohne Vorher, dazu Letzte Abfuellung, Melitherm und Spuele (v2.9.80)."""
import json
import re

from test_v2965 import _js, braucht_node
from test_v2970 import _druck, _kaesten


@braucht_node
def test_protokoll_spalten_und_haken():
    html = _druck(json.dumps({"2026-12-24": ["letzte", "melithermNach", "spueleNach"]}), ["2026-12-23", "2026-12-24"])
    assert _kaesten(html) == {"2026-12-23": [""] * 8, "2026-12-24": ["✓"] + [""] * 5 + ["✓"] * 2}
    kopf = re.search(r'<table class="rein"><thead>(.*?)</thead>', html, re.S)[1]
    assert re.findall(r"<th[^>]*>(.*?)</th>", kopf) == [
        "Abfülltag", "Letzte<br>Abfüllung", "Gläser", "Abfüller", "Eimer", "Melitherm", "Spüle",
        "vorher", "danach", "vorher", "danach", "danach", "danach", "danach"]


@braucht_node
def test_app_haken_je_tag():
    r = _js(["REINIGUNG", "reinigungLesen", "reinigungHTML"],
            "globalThis.esc=x=>x; return reinigungHTML({cleaning:'{\"T\":[\"letzte\"]}'},'T')")
    assert re.findall(r'data-rein="(.*?)"', r) == [
        "letzte", "glaeserVor", "glaeserNach", "abfuellerVor", "abfuellerNach", "eimerNach", "melithermNach", "spueleNach"]
    assert r.count("checked") == 1
