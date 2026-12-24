"""Wassergehalt beim Eimer (v2.9.77)."""
import sqlite3

from test_v2965 import _js, braucht_node
from test_v2967 import _los
from test_v2970 import BAUSTEINE, HILFEN


def test_speichern_aendern_und_backup(app):
    lid = _los(app)
    assert app.get("/api/honey_lots")[0]["waterPct"] == 0
    app.put(f"/api/honey_lots/{lid}", {"waterPct": 16.8})
    app.put(f"/api/honey_lots/{lid}", {"notes": "x"})          # andere Aenderung laesst den Wert stehen
    sicherung = app.get("/api/backup")
    app.put(f"/api/honey_lots/{lid}", {"waterPct": 0})
    app.post("/api/restore", sicherung)
    assert app.get("/api/honey_lots")[0]["waterPct"] == 16.8


def test_migration_alter_bestand(app):
    _los(app)
    con = sqlite3.connect(app.server.DB_PATH)
    con.execute("ALTER TABLE honey_lots DROP COLUMN waterPct"); con.commit(); con.close()
    app.server.init_db()
    assert app.get("/api/honey_lots")[0]["waterPct"] == 0


@braucht_node
def test_eingabe_und_hinweis():
    eingaben = "['','16,8','16.84','17 %','10','30','168','9,9','30,1','abc','-17']"
    assert _js(["parseDecimal", "wasserLesen"], f"return {eingaben}.map(wasserLesen)") == [
        0, 16.8, 16.8, 17, 10, 30, None, None, None, None, None]      # None = NaN
    assert _js(["wasserHinweis"], "return [0,18,20,20.1,NaN].map(n=>!!wasserHinweis(n))") == [False, False, False, True, False]


@braucht_node
def test_zeile_im_protokoll_nur_mit_wert():
    def druck(w):
        return _js(BAUSTEINE + ["zahlText"], HILFEN + f"return abfuellDruckHTML({{lot:'ST 1',waterPct:{w}}},[],false,'')")
    assert "<tr><th>Wassergehalt</th><td>16,8 %</td></tr>" in druck(16.8)
    assert "Wassergehalt" not in druck(0)
