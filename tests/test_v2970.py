"""Reinigung und Unterschrift im Abfuellprotokoll (v2.9.70)."""
import json
import re
import sqlite3

from test_v2965 import _js, braucht_node
from test_v2967 import _los

ALLE = ["glaeserVor", "glaeserNach", "abfuellerVor", "abfuellerNach", "eimerVor", "eimerNach"]
BAUSTEINE = ["reinigungLesen", "abfuellSummen", "abfuellTage", "abfuellDruckHTML", "REINIGUNG"]
HILFEN = """for (const n of ['esc','losName','fmtNum','fmtDate','fmtDateTime','kgText','glaeserText','kgZahl']) globalThis[n]=x=>String(x&&x.lot||x);
globalThis.DRUCK_FUSS='';"""


def _druck(cleaning, tage):
    los = json.dumps({"lot": "ST 1", "cleaning": cleaning})
    glaeser = json.dumps([{"nr": n, "date": t and t + "T10:00:00", "targetG": 500, "weightG": 501, "durationS": 9}
                          for n, t in enumerate(tage, 1)])
    return _js(BAUSTEINE, HILFEN + f"return abfuellDruckHTML({los},{glaeser},false,'')")


def _kaesten(html):
    zeilen = re.search(r'<table class="rein">.*?<tbody>(.*?)</tbody>', html, re.S)[1]
    return {z[0]: re.findall(r'class="kasten">(.*?)<', z[1]) for z in re.findall(r"<tr><td>(.*?)</td>(.*?)</tr>", zeilen, re.S)}


def test_haken_bleiben_beim_bearbeiten_und_aendern_sonst_nichts(app):
    lid = _los(app); text = json.dumps({"2026-12-24": ALLE[:2]})
    app.put(f"/api/honey_lots/{lid}", {"cleaning": text})
    app.put(f"/api/honey_lots/{lid}", {"notes": "x"})
    l = app.get("/api/honey_lots")[0]
    assert (l["cleaning"], l["notes"], l["lot"], l["amountKg"]) == (text, "x", "ST 12.06.2025", 25)


def test_migration_alter_bestand(app):
    _los(app)
    con = sqlite3.connect(app.server.DB_PATH)
    con.execute("ALTER TABLE honey_lots DROP COLUMN cleaning"); con.commit(); con.close()
    app.server.init_db()
    assert not app.get("/api/honey_lots")[0]["cleaning"]


@braucht_node
def test_protokoll_zeigt_haken_je_tag_und_leere_kaesten():
    html = _druck(json.dumps({"2026-12-23": ALLE, "2026-12-24": ["abfuellerVor"]}), ["2026-12-23", "2026-12-24", "2026-12-24"])
    assert _kaesten(html) == {"2026-12-23": ["✓"] * 6, "2026-12-24": ["", "", "✓", "", "", ""]}
    assert html.count("Datum, Unterschrift") == 1 and html.index("Alle Gläser") < html.index("Datum, Unterschrift")


@braucht_node
def test_ohne_oder_mit_kaputten_angaben_nur_leere_kaesten():
    for c in (None, "", "kaputt", "[]", "null"):
        assert _kaesten(_druck(c, ["2026-12-24", ""])) == {"2026-12-24": [""] * 6, "unbekannt": [""] * 6}, c


@braucht_node
def test_speichern_erhaelt_haken_vom_zweiten_geraet():
    r = _js(["reinigungLesen", "reinigungSpeichern"], """const db={id:'a',cleaning:'{"T1":["eimerVor"],"T2":["glaeserVor"]}'};
      globalThis.apiGet=async()=>[db]; globalThis.api=async(m,p,b)=>Object.assign(db,b);
      await reinigungSpeichern('a','T1','glaeserVor',true); await reinigungSpeichern('a','T2','glaeserVor',false);
      return JSON.parse(db.cleaning)""")
    assert r == {"T1": ["eimerVor", "glaeserVor"]}
