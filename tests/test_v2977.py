"""Wassergehalt beim Eimer (v2.9.77)."""
import re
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


def test_melitherm_und_erwaermung_speichern_und_backup(app):
    lid = _los(app)
    neu = {"melitherm": True, "warmed": True, "warmTempC": 38.5, "warmMethod": "Wasserbad"}
    lesen = lambda: {k: app.get("/api/honey_lots")[0][k] for k in neu}
    assert not any(lesen().values())
    app.put(f"/api/honey_lots/{lid}", neu)
    app.put(f"/api/honey_lots/{lid}", {"notes": "x"})
    sicherung = app.get("/api/backup")
    app.put(f"/api/honey_lots/{lid}", {"melitherm": False, "warmed": False, "warmTempC": 0, "warmMethod": ""})
    assert not any(lesen().values())
    app.post("/api/restore", sicherung)
    assert lesen() == neu


@braucht_node
def test_angaben_zum_erwaermen():
    def lesen(*a):
        return _js(["parseDecimal", "waermeLesen"], "return waermeLesen(%s,%r,%r)" % (str(a[0]).lower(), *a[1:]))
    assert lesen(True, "38,5 °C", "Wasserbad") == {"warmed": True, "warmTempC": 38.5, "warmMethod": "Wasserbad"}
    # Haken wieder entfernt: Reste im verborgenen Feld nicht speichern
    assert lesen(False, "38", "Wasserbad") == {"warmed": False, "warmTempC": 0, "warmMethod": ""}
    for grad, womit in (("", "Wasserbad"), ("380", "Wasserbad"), ("abc", "Wasserbad"), ("38", "")):
        assert lesen(True, grad, womit).startswith("Bitte"), grad


@braucht_node
def test_protokoll_melitherm_und_erwaermung():
    def zeilen(los):
        html = _js(BAUSTEINE + ["waermeText"], HILFEN + f"return abfuellDruckHTML({los},[],false,'')")
        return [re.sub("<.*?>", "", re.search(f"<th>{t}</th><td>(.*?)</td>", html)[1]) for t in ("Melitherm", "Erwärmt")]
    assert zeilen("{lot:'ST 1',melitherm:1,warmed:1,warmTempC:38.5,warmMethod:'Wärmeschrank'}") == ["✓ eingesetzt", "✓ 38,5 °C, Wärmeschrank"]
    assert zeilen("{lot:'ST 1'}") == [" eingesetzt", " ja"]          # leeres Kaestchen, auf Papier ankreuzbar


@braucht_node
def test_links_bleibt_platz_zum_lochen():
    html = _js(BAUSTEINE, HILFEN + "return abfuellDruckHTML({lot:'ST 1'},[],false,'')")
    assert "@page{margin:1.5cm 1cm 1.5cm 2cm}" in html      # Lochung reicht bis 1,5 cm; Breite bleibt 18 cm
