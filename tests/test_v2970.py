"""Reinigung und Unterschrift im Abfuellprotokoll, Drucken aus der iPhone-App (v2.9.70)."""
import json
import re
import sqlite3
import time
import urllib.error
import urllib.request

from test_v2965 import _js, braucht_node
from test_v2967 import _los

ALLE = ["glaeserVor", "glaeserNach", "abfuellerVor", "abfuellerNach", "eimerVor", "eimerNach"]
BAUSTEINE = ["reinigungLesen", "abfuellSummen", "abfuellTage", "abfuellDruckHTML", "schriftPlus5", "REINIGUNG", "REINIGUNG_IMMER", "reinigungAn", "IMKEREI_CSS", "mhdListe", "mhdText"]
LEER = ["", "✓", "✓"] + [""] * 5      # Glaeser und Abfueller vorher sind immer abgehakt
HILFEN = """for (const n of ['esc','losName','fmtNum','fmtDate','fmtDateTime','kgText','glaeserText','kgZahl']) globalThis[n]=x=>String(x&&x.lot||x);
globalThis.DRUCK_FUSS=''; globalThis.istIPhone=()=>false;"""


def _druck(cleaning, tage):
    los = json.dumps({"lot": "ST 1", "cleaning": cleaning})
    glaeser = json.dumps([{"nr": n, "date": t and t + "T10:00:00", "targetG": 500, "weightG": 501, "durationS": 9}
                          for n, t in enumerate(tage, 1)])
    return _js(BAUSTEINE, HILFEN + f"return abfuellDruckHTML({los},{glaeser},false,'')")


def _kaesten(html):
    zeilen = re.search(r'<table class="rein">.*?<tbody>(.*?)</tbody>', html, re.S)[1]
    return {z[0]: re.findall(r'class="kasten m">(.*?)<', z[1]) for z in re.findall(r"<tr><td>(.*?)</td>(.*?)</tr>", zeilen, re.S)}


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
    assert _kaesten(html) == {"2026-12-23": [""] + ["✓"] * 5 + [""] * 2, "2026-12-24": ["", "✓", "✓"] + [""] * 5}
    assert html.count('<div class="zettel">') == 1
    assert html.count("Datum, Unterschrift") == 1 and html.index("Alle Gläser") < html.index("Datum, Unterschrift")


@braucht_node
def test_ohne_oder_mit_kaputten_angaben_nur_leere_kaesten():
    for c in (None, "", "kaputt", "[]", "null"):
        assert _kaesten(_druck(c, ["2026-12-24", ""])) == {"2026-12-24": LEER, "unbekannt": LEER}, c


@braucht_node
def test_speichern_erhaelt_haken_vom_zweiten_geraet():
    r = _js(["REINIGUNG_IMMER", "reinigungLesen", "reinigungSpeichern"], """const db={id:'a',cleaning:'{"T1":["eimerNach"],"T2":["glaeserNach"]}'};
      globalThis.apiGet=async()=>[db]; globalThis.api=async(m,p,b)=>Object.assign(db,b);
      await reinigungSpeichern('a','T1','glaeserNach',true); await reinigungSpeichern('a','T2','glaeserNach',false);
      return JSON.parse(db.cleaning)""")
    assert r == {"T1": ["eimerNach", "glaeserNach"]}


# ---------- Drucken aus der iPhone-App ----------

def _anmeldung_an(app, monkeypatch):
    monkeypatch.setattr(app.server, "ZUGANG_DEAKTIVIERT", False)
    app.server.setze_zugang_passwort("test1234")


def test_drucklink_geht_ohne_login_aber_nur_kurz(app, monkeypatch):
    pfad = app.post("/api/druckseite", {"html": "<p>Grüße</p>"})["pfad"]
    _anmeldung_an(app, monkeypatch)
    status, daten, kopf = app.request("GET", pfad)
    assert (status, daten.decode()) == (200, "<p>Grüße</p>")
    assert kopf["Cache-Control"] == "no-store" and "default-src 'none'" in kopf["Content-Security-Policy"]
    assert app.request("POST", "/api/druckseite", {"html": "x"})[0] == 403      # ablegen nur angemeldet
    assert app.request("GET", "/druck/falsch")[0] == 404
    spaeter = time.time() + app.server.DRUCK_GUELTIG_SEKUNDEN + 1
    monkeypatch.setattr(app.server.time, "time", lambda: spaeter)
    status, daten, _ = app.request("GET", pfad)
    assert status == 404 and "abgelaufen" in daten.decode()


def test_druckseiten_begrenzt(app):
    pfade = [app.post("/api/druckseite", {"html": str(n)})["pfad"] for n in range(app.server.DRUCK_MAX_SEITEN + 1)]
    assert [app.request("GET", p)[0] for p in (pfade[0], pfade[1], pfade[-1])] == [404, 200, 200]
    for falsch in ({}, {"html": ""}, {"html": 5}):
        assert app.request("POST", "/api/druckseite", falsch)[0] == 400


@braucht_node
def test_nur_die_iphone_app_geht_ueber_safari():
    def lauf(app_modus, protokoll):
        return _js(["druckeSeite"], """const r=[]; globalThis.istIPhoneApp=()=>%s; globalThis.alert=t=>r.push('alert '+t.slice(0,10));
          globalThis.location={protocol:'%s',host:'bee.example'}; globalThis.api=async(m,p,b)=>{r.push(p+' '+b.html);return {pfad:'/druck/abc'}};
          globalThis.window={open:()=>({document:{write:h=>r.push('fenster '+h),close(){}}})};
          await druckeSeite('H'); return [r, location.href||null]""" % (app_modus, protokoll))
    assert lauf("true", "https:") == [["./api/druckseite H"], "x-safari-https://bee.example/druck/abc"]
    assert lauf("true", "http:") == [["alert In der App"], None]
    assert lauf("false", "https:") == [["fenster H"], None]


def _login(app, passwort, geraet=None):
    kopf = {"X-Forwarded-For": geraet} if geraet else {}
    class Bleib(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a): return None
    try:
        return urllib.request.build_opener(Bleib).open(urllib.request.Request(
            app.url + "/login", data=b"passwort=" + passwort.encode(), headers=kopf), timeout=10).status
    except urllib.error.HTTPError as e:
        return e.code


def test_login_bremse_unterscheidet_geraete_hinter_nginx(app, monkeypatch):
    _anmeldung_an(app, monkeypatch); monkeypatch.setattr(app.server.time, "sleep", lambda s: None)
    assert [_login(app, "falsch", "192.168.1.5") for _ in range(6)] == [200] * 4 + [429] * 2
    assert _login(app, "test1234", "192.168.1.5") == 429
    assert _login(app, "test1234", "192.168.1.6") == 302
    assert _login(app, "test1234") == 302
    # wechselnde, erfundene Absender helfen nicht: Gesamtgrenze je Verbindung
    for n in range(30): _login(app, "falsch", f"10.0.0.{n}")
    assert _login(app, "falsch", "10.0.1.1") == 429
