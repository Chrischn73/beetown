"""Archivseite der Waagen: Jahresuebersicht, Messwerte loeschen und gegen erneuten Abruf sperren (seit v3.0.04)."""
import json
import urllib.error

import pytest

from test_waagen import TAG, anlegen, messwerte, netz, seit, seite, ts, uhr  # noqa: F401  (uhr, netz sind Fixtures)

MITTAG = ts(2026, 6, 20, 12)
TAGE = [(ts(2026, 6, d, 23), 20.0 + d) for d in range(10, 20)]     # 10. bis 19.6., je Tag +1 kg


@pytest.fixture
def voll(app, uhr, netz):  # noqa: F811
    """DUO1 mit Volk 7 seit 15.6.; auf der beelogger-Seite stehen zehn Tage."""
    _, waage, volk = anlegen(app)
    seit(app, 2026, 6, 15)
    netz.seiten.update({"beelogger.csv": seite(TAGE), "month.csv": seite(TAGE), "week.csv": seite(TAGE[-7:])})
    assert app.post(f"/api/waagen/{waage}/abrufen")["neu"] == 10
    netz.abrufe.clear()
    return waage, volk


def loeschen(app, art, rid, von, bis, **extra):
    return app.post("/api/waagen_daten_loeschen", {"art": art, "id": rid, "von": von, "bis": bis, **extra})


def sperren(app): return app.get("/api/waagen_archiv")["sperren"]


def test_uebersicht(app, voll):
    waage, volk = voll
    a = app.get("/api/waagen_archiv")
    assert a["jahr"] == 2026 and a["jahre"] == [2026] and a["sperren"] == []
    v, = a["voelker"]
    assert (v["name"], v["orte"], v["waagen"], v["status"], v["anzahl"]) == ("7", ["Waldrand"], ["DUO1"], "", 5)
    assert (v["kg"], v["tage"], v["trachttage"], v["vorjahr"]) == (4.0, 4, 4, None)
    assert a["ohneVolk"] == [{"id": waage, "name": "DUO1", "entfernt": False, "anzahl": 5, "von": TAGE[0][0], "bis": TAGE[4][0]}]
    leer = app.get("/api/waagen_archiv?jahr=2024")
    assert leer["voelker"] == [] and leer["ohneVolk"] == [] and leer["jahre"] == [2026, 2024]
    for falsch in ("x", "1999", "-5"): assert app.request("GET", f"/api/waagen_archiv?jahr={falsch}")[0] == 400
    assert app.get(f"/api/waagen_voelker/{volk}?von=1&bis=9")["name"] == "7" and app.get(f"/api/waagen/{waage}?von=1&bis=9")["name"] == "DUO1"


def test_uebersicht_ohne_waagen(app, uhr):  # noqa: F811
    assert app.get("/api/waagen_archiv") == {"jahr": 2026, "jahre": [2026], "voelker": [], "ohneVolk": [], "sperren": []}


def test_vorjahr_und_geloeschtes_volk(app, voll, uhr):  # noqa: F811
    waage, volk = voll
    con = app.db(); leer = (None,) * (len(app.server.MESSWERTE) - 6)
    con.execute("UPDATE scale_periods SET fromTs=?", (ts(2025, 5, 1),))
    app.server.messwerte_speichern(con, waage, [(ts(2025, 6, d, 23), None, 9.0, None, None, None, 30.0 + d / 2) + leer for d in range(1, 4)])
    con.commit(); con.close()
    assert app.get("/api/waagen_archiv")["jahre"] == [2026, 2025]
    assert app.get("/api/waagen_archiv")["voelker"][0]["vorjahr"]["kg"] == 1.0
    assert app.get("/api/waagen_archiv?jahr=2025")["voelker"][0]["vorjahr"] is None
    app.post(f"/api/colonies/{volk}/archive")
    v, = app.get("/api/waagen_archiv")["voelker"]
    assert (v["name"], v["status"]) == ("7", "archiviert")
    app.delete(f"/api/colonies/{volk}")
    v, = app.get("/api/waagen_archiv")["voelker"]
    assert (v["name"], v["status"], v["orte"]) == ("7", "gelöscht", ["Waldrand"])


def test_vorschau_aendert_nichts(app, voll):
    waage, _ = voll
    r = loeschen(app, "waage", waage, ts(2026, 6, 13), ts(2026, 6, 17), pruefen=True)
    assert r == {"anzahl": 4, "von": ts(2026, 6, 13, 23), "bis": ts(2026, 6, 16, 23), "ohneVolk": 2,
                 "voelker": [{"name": "7", "anzahl": 2}], "aufhebbar": True}
    assert len(messwerte(app)) == 10 and sperren(app) == []


def test_geloeschtes_kommt_nicht_wieder(app, voll, netz):  # noqa: F811
    waage, _ = voll
    assert loeschen(app, "waage", waage, ts(2026, 6, 14), ts(2026, 6, 16))["anzahl"] == 2
    bleibt = [w for w in TAGE if not ts(2026, 6, 14) <= w[0] < ts(2026, 6, 16)]
    assert messwerte(app) == bleibt
    assert app.post(f"/api/waagen/{waage}/abrufen") == {"neu": 0, "fehler": ""}       # Wochenansicht
    netz.seiten["week.csv"] = netz.seiten["month.csv"] = seite([])                     # lange still: Gesamtansicht
    assert app.post(f"/api/waagen/{waage}/abrufen")["neu"] == 0
    assert netz.abrufe[-1] == "beelogger.csv" and messwerte(app) == bleibt


def test_neueste_geloescht_neues_kommt_trotzdem(app, voll, uhr, netz):  # noqa: F811
    """Ganzes Jahr mitten im Jahr geloescht: Die Sperre endet jetzt, nicht erst Silvester."""
    waage, _ = voll
    assert loeschen(app, "waage", waage, ts(2026, 1, 1), ts(2027, 1, 1))["anzahl"] == 10
    assert sperren(app)[0]["toTs"] == MITTAG + 1
    uhr.jetzt += TAG
    netz.seiten["week.csv"] = seite(TAGE[-6:] + [(MITTAG + TAG, 44.0)])
    assert app.post(f"/api/waagen/{waage}/abrufen")["neu"] == 1
    assert messwerte(app) == [(MITTAG + TAG, 44.0)] and netz.abrufe == ["week.csv"]    # nicht jedes Mal die Gesamtansicht


def test_volk_loescht_nur_seine_zeit(app, voll):
    _, volk = voll
    r = loeschen(app, "volk", volk, ts(2026, 1, 1), ts(2027, 1, 1))
    assert (r["anzahl"], r["ohneVolk"], r["voelker"]) == (5, 0, [{"name": "7", "anzahl": 5}])
    assert messwerte(app) == TAGE[:5] and sperren(app)[0]["fromTs"] == ts(2026, 6, 15)


def test_wieder_holen(app, voll, netz):  # noqa: F811
    waage, _ = voll
    loeschen(app, "waage", waage, ts(2026, 6, 12), ts(2026, 6, 13))
    loeschen(app, "waage", waage, ts(2026, 6, 11), ts(2026, 6, 14))                    # die kleine Sperre geht darin auf
    s, = sperren(app)
    assert s["anzahl"] == 3 and s["aufhebbar"] and s["name"] == "DUO1"
    gut, netz.seiten["beelogger.csv"] = netz.seiten["beelogger.csv"], urllib.error.URLError("weg")
    r = app.post(f"/api/waagen_sperre/{s['id']}/aufheben")
    assert r["neu"] == 0 and "nicht erreichbar" in r["fehler"] and len(sperren(app)) == 1   # Abruf gescheitert: Sperre bleibt
    netz.seiten["beelogger.csv"] = gut
    assert app.post(f"/api/waagen_sperre/{s['id']}/aufheben") == {"neu": 3, "fehler": ""}
    assert messwerte(app) == TAGE and sperren(app) == []
    assert app.request("POST", f"/api/waagen_sperre/{s['id']}/aufheben")[0] == 404


def test_entfernte_waage(app, voll):
    waage, _ = voll
    app.delete(f"/api/scales/{waage}")
    assert app.get("/api/waagen_archiv")["ohneVolk"][0]["entfernt"]
    assert loeschen(app, "waage", waage, 0, ts(2026, 6, 12))["aufhebbar"] is False
    s, = sperren(app)
    assert not s["aufhebbar"] and app.request("POST", f"/api/waagen_sperre/{s['id']}/aufheben")[0] == 404
    app.delete(f"/api/waagen_komplett/{waage}")
    con = app.db()
    assert con.execute("SELECT COUNT(*) FROM scale_locks").fetchone()[0] == 0; con.close()


def test_ungueltiges_wird_abgelehnt(app, voll):
    waage, _ = voll
    for body in ({"art": "waage", "id": waage}, {"art": "waage", "id": waage, "von": 5, "bis": 5},
                 {"art": "alle", "id": waage, "von": 1, "bis": 5}, {"art": "waage", "id": waage, "von": "x", "bis": 5}):
        assert app.request("POST", "/api/waagen_daten_loeschen", body)[0] == 400
    for art in ("waage", "volk"):
        assert app.request("POST", "/api/waagen_daten_loeschen", {"art": art, "id": "weg", "von": 1, "bis": 5})[0] == 404
    # Zeitraum ohne Messwerte hinterlaesst keine Sperre
    assert loeschen(app, "waage", waage, ts(2025, 1, 1), ts(2025, 2, 1))["anzahl"] == 0 and sperren(app) == []
    assert app.request("POST", "/api/scale_locks", {"scaleId": waage})[0] == 404 and len(messwerte(app)) == 10


def test_sperre_ueberlebt_backup(app, voll, netz, request):  # noqa: F811
    waage, _ = voll
    loeschen(app, "waage", waage, ts(2026, 6, 14), ts(2026, 6, 16))
    vorher = messwerte(app)
    for pfad, art in (("/api/backup?format=zip", "application/zip"), ("/api/backup", "application/json")):
        app.json("POST", "/api/restore", raw=app.request("GET", pfad)[1], content_type=art)
        assert app.post(f"/api/waagen/{waage}/abrufen")["neu"] == 0 and messwerte(app) == vorher and len(sperren(app)) == 1
    alt = json.loads(app.request("GET", "/api/backup")[1]); del alt["scale_locks"]       # Backup von vor v3.0.04
    app.post("/api/restore", alt)
    assert sperren(app) == []
