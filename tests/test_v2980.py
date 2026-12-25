"""Reinigung: Eimer ohne Vorher, dazu Letzte Abfuellung, Melitherm und Spuele (v2.9.80)."""
import json
import re

from test_v2965 import _js, braucht_node
from test_v2970 import LEER, _druck, _kaesten


@braucht_node
def test_protokoll_spalten_und_haken():
    html = _druck(json.dumps({"2026-12-24": ["letzte", "melithermNach", "spueleNach"]}), ["2026-12-23", "2026-12-24"])
    assert _kaesten(html) == {"2026-12-23": LEER, "2026-12-24": ["✓"] * 3 + [""] * 3 + ["✓"] * 2}
    kopf = re.search(r'<table class="rein"><thead>(.*?)</thead>', html, re.S)[1]
    assert re.findall(r"<th[^>]*>(.*?)</th>", kopf) == [
        "Abfülltag", "Letzte<br>Abfüllung", "Vorher gereinigt", "Danach gereinigt",
        "Gläser", "Abfüller", "Gläser", "Abfüller", "Eimer", "Melitherm", "Spüle"]


@braucht_node
def test_app_haken_je_tag():
    r = _js(["REINIGUNG", "REINIGUNG_IMMER", "reinigungAn", "reinigungLesen", "reinigungHTML"],
            "globalThis.esc=x=>x; return reinigungHTML({cleaning:'{\"T\":[\"letzte\"]}'},'T')")
    assert re.findall(r'data-rein="(.*?)"', r) == [
        "letzte", "glaeserVor", "glaeserNach", "abfuellerVor", "abfuellerNach", "eimerNach", "melithermNach", "spueleNach"]
    assert r.count("checked") == 3      # letzte, dazu Glaeser und Abfueller vorher


@braucht_node
def test_vorher_laesst_sich_abwaehlen_und_wieder_setzen():
    r = _js(["REINIGUNG_IMMER", "reinigungLesen", "reinigungSpeichern"], """const db={id:'a',cleaning:''};
      globalThis.apiGet=async()=>[db]; globalThis.api=async(m,p,b)=>Object.assign(db,b);
      await reinigungSpeichern('a','T','glaeserVor',false); const aus=db.cleaning;
      await reinigungSpeichern('a','T','glaeserVor',true); return [aus, db.cleaning]""")
    assert r == ['{"T":["glaeserVorNein"]}', "{}"]
    assert _kaesten(_druck(json.dumps({"2026-12-24": ["glaeserVorNein"]}), ["2026-12-24"]))["2026-12-24"][:3] == ["", "", "✓"]
