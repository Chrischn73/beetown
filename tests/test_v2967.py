"""Abfuellung (v2.9.67): Eimer/Lose, Schnittstelle fuer den Honigabfueller, Druck."""
import json
import re
import urllib.error
import urllib.request

import pytest

from test_v2965 import _js, braucht_node


def _schluessel(app):
    adresse = app.post("/api/abfueller_schluessel")["adresse"]
    m = re.fullmatch(r"http://[^/:]+:\d+/api/abfueller#([0-9a-f]{32})", adresse)
    assert m, adresse
    return m.group(1)


def _geraet(app, key, methode, pfad, body=None, roh=None):
    daten = roh if roh is not None else (json.dumps(body).encode() if body is not None else None)
    kopf = {"X-Abfueller-Version": "BB3-FLOW"}
    if key is not None:
        kopf["X-Abfueller-Key"] = key
    req = urllib.request.Request(app.url + pfad, data=daten, method=methode, headers=kopf)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def _glas(nr, **mehr):
    return {"start": 0xABCD1234, "nr": nr, "zeit": "2026-12-23T11:30:00", "los": "ST 12.06.2025",
            "sorte": "Sommertracht", "soll": 500, "ist": 503, "glas": "DIB", "dauer": 43,
            "ersetzt": 0, "vorzeitig": False, **mehr}


def _los(app, lot="ST 12.06.2025", **mehr):
    return app.post("/api/honey_lots", {"lot": lot, "honeyType": "Sommertracht", "date": "2025-06-12",
                                        "amountKg": 25, "buckets": 2, **mehr})["id"]


def _glaeser(app, lot="ST%2012.06.2025"):
    return app.get("/api/honey_fillings?lot=" + lot)


# ---------- Zugang ----------

def test_geraet_kommt_ohne_login_aber_nur_mit_schluessel_an_seine_zwei_adressen(app, monkeypatch):
    _los(app)
    assert _geraet(app, "", "GET", "/api/abfueller/eimer")[0] == 403      # noch kein Schluessel vergeben
    key = _schluessel(app)
    app.server.setze_zugang_passwort("geheim")
    monkeypatch.setattr(app.server, "ZUGANG_DEAKTIVIERT", False)
    assert _geraet(app, key, "GET", "/api/abfueller/eimer") == (200, "ST 12.06.2025\tSommertracht\n")
    assert _geraet(app, key, "POST", "/api/abfueller/glas", _glas(1))[0] == 200
    for falsch in (None, "", "0" * 32, key[:-1], key.upper() + "x"):
        assert _geraet(app, falsch, "GET", "/api/abfueller/eimer")[0] == 403
        assert _geraet(app, falsch, "POST", "/api/abfueller/glas", _glas(2))[0] == 403
    # der Schluessel oeffnet sonst nichts
    assert _geraet(app, key, "GET", "/api/honey_lots")[0] == 401
    assert _geraet(app, key, "GET", "/api/settings")[0] == 401
    assert _geraet(app, key, "POST", "/api/abfueller_schluessel", {})[0] == 403
    assert _geraet(app, key, "GET", "/api/abfueller/../honey_lots")[0] == 404
    assert app.db().execute("SELECT COUNT(*) FROM honey_fillings").fetchone()[0] == 1


def test_neuer_schluessel_sperrt_den_alten_und_steht_nirgends_im_klartext(app):
    alt = _schluessel(app); neu = _schluessel(app)
    assert _geraet(app, alt, "GET", "/api/abfueller/eimer")[0] == 403
    assert _geraet(app, neu, "GET", "/api/abfueller/eimer")[0] == 200
    assert neu not in json.dumps(app.get("/api/settings"))
    s = app.get("/api/abfueller_status")
    assert s["eingerichtet"] and s["zeit"] and s["version"] == "BB3-FLOW"


def test_restore_laesst_den_abfueller_verbunden(app):
    backup = app.get("/api/backup")
    key = _schluessel(app)
    app.post("/api/restore", backup)
    assert _geraet(app, key, "GET", "/api/abfueller/eimer")[0] == 200


# ---------- Glaeser ----------

def test_glas_zaehlt_nur_einmal_auch_wenn_die_antwort_verloren_ging(app):
    key = _schluessel(app); _los(app)
    for _ in range(3):
        assert _geraet(app, key, "POST", "/api/abfueller/glas", _glas(7))[0] == 200
    g = _glaeser(app)
    assert len(g) == 1 and (g[0]["weightG"], g[0]["nr"], g[0]["durationS"]) == (503, 7, 43)
    # gleiche Nummer nach geloeschtem Geraetespeicher: anderer Einschaltvorgang, eigenes Glas
    _geraet(app, key, "POST", "/api/abfueller/glas", _glas(7, start=5, ist=499))
    assert len(_glaeser(app)) == 2
    l = app.get("/api/honey_lots")[0]
    assert (l["glasses"], l["filledG"], l["amountKg"], l["buckets"]) == (2, 1002, 25.0, 2)


def test_nachgefuelltes_glas_ersetzt_das_alte_und_bleibt_im_umgebuchten_eimer(app):
    key = _schluessel(app); _los(app); ziel = _los(app, "RA 01.05.2026", honeyType="Raps")
    _geraet(app, key, "POST", "/api/abfueller/glas", _glas(1, ist=412))
    app.post("/api/honey_fillings/umbuchen", {"ids": [_glaeser(app)[0]["id"]], "lotId": ziel})
    _geraet(app, key, "POST", "/api/abfueller/glas", _glas(2, ist=504, ersetzt=1))
    assert _glaeser(app) == []
    g = _glaeser(app, "RA%2001.05.2026")
    assert [(x["nr"], x["weightG"], x["honeyType"]) for x in g] == [(2, 504, "Raps")]


@pytest.mark.parametrize("kaputt", [
    {"zeit": ""}, {"zeit": "gestern"}, {"ist": "viel"}, {"ist": None}, {"los": "<b>x</b>"}, {"sorte": "x" * 99},
    {"dauer": 1e400}, {"glas": None}, {"start": "x"}])
def test_kaputte_einzelwerte_blockieren_die_schlange_nicht(app, kaputt):
    key = _schluessel(app)
    assert _geraet(app, key, "POST", "/api/abfueller/glas", _glas(1, **kaputt))[0] == 200
    assert app.db().execute("SELECT COUNT(*) FROM honey_fillings").fetchone()[0] == 1


def test_muell_und_zu_grosse_anfragen_werden_abgelehnt(app):
    key = _schluessel(app)
    assert _geraet(app, key, "POST", "/api/abfueller/glas", roh=b"{kaputt")[0] == 400
    assert _geraet(app, key, "POST", "/api/abfueller/glas", roh=b"x" * 5000)[0] == 413
    assert app.db().execute("SELECT COUNT(*) FROM honey_fillings").fetchone()[0] == 0


def test_unbekanntes_los_wird_angelegt_und_ohne_los_geht_nichts_verloren(app):
    key = _schluessel(app)
    _geraet(app, key, "POST", "/api/abfueller/glas", _glas(1, los="FT 01.06.2026", sorte="Frühtracht"))
    _geraet(app, key, "POST", "/api/abfueller/glas", _glas(2, los="", sorte=""))
    lose = {l["lot"]: l for l in app.get("/api/honey_lots")}
    assert lose["FT 01.06.2026"]["honeyType"] == "Frühtracht" and lose[""]["glasses"] == 1
    # der leere Eintrag taucht am Geraet nicht auf
    assert _geraet(app, key, "GET", "/api/abfueller/eimer")[1] == "FT 01.06.2026\tFrühtracht\n"
    # nachtraeglich benennen nimmt die Glaeser mit
    app.put(f"/api/honey_lots/{lose['']['id']}", {"lot": "RA 1", "honeyType": "Raps"})
    assert _glaeser(app, "RA%201")[0]["honeyType"] == "Raps"


# ---------- Lose ----------

def test_eimerliste_nur_offene_neueste_zuerst_hoechstens_zwanzig(app):
    key = _schluessel(app)
    for i in range(1, 25):
        _los(app, f"ST {i}", date=f"2025-06-{i:02d}")
    fertig = [l for l in app.get("/api/honey_lots") if l["lot"] == "ST 24"][0]
    app.put(f"/api/honey_lots/{fertig['id']}", {"status": "done"})
    zeilen = _geraet(app, key, "GET", "/api/abfueller/eimer")[1].splitlines()
    assert len(zeilen) == 20 and zeilen[0] == "ST 23\tSommertracht"


def test_losnummer_ist_eindeutig_und_passt_ins_geraet(app):
    _los(app); zweites = _los(app, "ST 2")
    for falsch in ("ST 12.06.2025", " ST 12.06.2025 ", "", "x" * 24, "a\tb", "a;b", 'a"b', "-a"):
        assert app.request("POST", "/api/honey_lots", {"lot": falsch})[0] == 400, falsch
    assert app.request("PUT", f"/api/honey_lots/{zweites}", {"lot": "ST 12.06.2025"})[0] == 400
    app.put(f"/api/honey_lots/{zweites}", {"lot": "ST 2", "notes": "gleich geblieben"})
    # iPhone schickt Umlaute teils zerlegt (NFD)
    lid = _los(app, "Fru\u0308h 1")
    assert [l for l in app.get("/api/honey_lots") if l["id"] == lid][0]["lot"] == "Früh 1"


def test_neues_los_doppelt_gespeichert_bleibt_eines(app):
    b = {"lot": "ST 9", "honeyType": "Raps", "neueId": "abc123"}
    app.post("/api/honey_lots", b); app.post("/api/honey_lots", b)
    assert len(app.get("/api/honey_lots")) == 1


def test_umbenennen_nimmt_glaeser_mit_und_loeschen_raeumt_auf(app):
    key = _schluessel(app); lid = _los(app)
    _geraet(app, key, "POST", "/api/abfueller/glas", _glas(1))
    app.put(f"/api/honey_lots/{lid}", {"lot": "ST 13.06.2025"})
    assert _glaeser(app) == [] and len(_glaeser(app, "ST%2013.06.2025")) == 1
    app.delete(f"/api/honey_lots/{lid}")
    assert app.db().execute("SELECT COUNT(*) FROM honey_fillings").fetchone()[0] == 0


# ---------- app.js ----------

@braucht_node
def test_losvorschlag_und_summen():
    r = _js(["losVorschlag", "abfuellSummen", "abfuellTage"], """return [losVorschlag('ST','2025-06-12'), losVorschlag('','2025-06-12'), losVorschlag('ST',''),
      abfuellSummen([{targetG:500,weightG:504,durationS:40},{targetG:500,weightG:498,durationS:0},{targetG:250,weightG:251,durationS:20}]),
      abfuellTage([{date:'2026-12-01T10:00:00'},{date:''},{date:'2026-12-03T09:00:00'}]).map(t=>t.tag)]""")
    assert r[:3] == ["ST 12.06.2025", "12.06.2025", "ST"]
    assert r[3][0] == {"soll": 500, "anzahl": 2, "summe": 1002, "schnitt": 501, "min": 498, "max": 504, "unter": 1, "dauer": 40}
    assert r[3][1]["soll"] == 250 and r[4] == ["", "2026-12-03", "2026-12-01"]
