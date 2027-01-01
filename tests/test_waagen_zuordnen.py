"""Waage und Volk von der Waagen-Seite aus: zuordnen, abnehmen, Zeitraum und Waage loeschen (seit v3.0.03)."""
import json

import pytest

from test_waagen import TAG, anlegen, ts, uhr, zeitraeume  # noqa: F401  (uhr ist eine Fixture)


@pytest.fixture
def zwei(app, uhr):
    """DUO1 mit Volk 7 seit 1.5., dazu DUO2 mit Volk 8. Jetzt ist 20 Tage spaeter."""
    uhr.jetzt = ts(2026, 5, 1)
    ort, a, sieben = anlegen(app)
    b = app.post("/api/scales", {"name": "DUO2"})["id"]
    acht = app.post("/api/colonies", {"apiaryId": ort, "name": "8", "scaleId": b})["id"]
    uhr.jetzt += 20 * TAG
    return a, b, sieben, acht


def messen(app, sid, n=3):
    con = app.db(); leer = (None,) * (len(app.server.MESSWERTE) - 7)
    app.server.messwerte_speichern(con, sid, [(app.server.jetzt_ts() - i * 3600, None, 15.0, None, None, None, 30.0, 4.0) + leer for i in range(n)])
    con.commit(); con.close()


def scale_von(app, cid): return app.get(f"/api/colonies/{cid}")["scaleId"] or ""
def anzahl(app, tabelle, sid):
    con = app.db()
    try: return con.execute(f"SELECT COUNT(*) FROM {tabelle} WHERE scaleId=?", (sid,)).fetchone()[0]
    finally: con.close()


def test_zuordnen_warnt_wenn_das_volk_schon_eine_waage_hat(app, zwei):
    a, b, sieben, acht = zwei
    status, daten, _ = app.request("POST", f"/api/waagen/{b}/zuordnen", {"colonyId": sieben})
    assert status == 409 and "steht schon auf der Waage „DUO1“" in json.loads(daten)["error"]
    assert scale_von(app, sieben) == a                                        # nichts geaendert
    app.post(f"/api/waagen/{b}/zuordnen", {"colonyId": sieben, "wechselVon": a, "allein": True})
    assert (scale_von(app, sieben), scale_von(app, acht)) == (b, "")
    assert zeitraeume(app, a)[0]["toTs"] == app.server.jetzt_ts()             # alte Zeit bleibt als beendet
    assert [(z["colonyName"], z["toTs"] == 0) for z in zeitraeume(app, b)] == [("8", False), ("7", True)]


def test_zuordnen_zu_zweit_und_wiederholt(app, zwei):
    a, b, sieben, acht = zwei
    for _ in range(2): app.post(f"/api/waagen/{b}/zuordnen", {"colonyId": sieben, "wechselVon": a, "allein": False})
    assert (scale_von(app, sieben), scale_von(app, acht)) == (b, b) and len(zeitraeume(app, b)) == 2


def test_zuordnen_lehnt_unbekanntes_ab(app, zwei):
    a, b, sieben, acht = zwei
    assert app.request("POST", "/api/waagen/weg/zuordnen", {"colonyId": sieben})[0] == 404
    assert app.request("POST", f"/api/waagen/{a}/zuordnen", {"colonyId": "weg"})[0] == 404
    app.post(f"/api/colonies/{acht}/archive")
    assert app.request("POST", f"/api/waagen/{a}/zuordnen", {"colonyId": acht, "wechselVon": b})[0] == 404
    messen(app, b); app.delete(f"/api/scales/{b}")                            # entfernte Waage
    assert app.request("POST", f"/api/waagen/{b}/zuordnen", {"colonyId": sieben, "wechselVon": a})[0] == 404


def test_abnehmen_behaelt_den_zeitraum(app, zwei):
    a, _, sieben, _ = zwei
    app.post("/api/colonies/bulk-update", {"ids": [sieben], "fields": {"scaleId": ""}})
    z, = zeitraeume(app, a); assert z["toTs"] == app.server.jetzt_ts() and scale_von(app, sieben) == ""


def test_zeitraum_loeschen(app, zwei):
    a, b, sieben, _ = zwei; messen(app, a)
    app.delete(f"/api/waagen_zeitraum/{zeitraeume(app, a)[0]['id']}")
    assert zeitraeume(app, a) == [] and scale_von(app, sieben) == ""          # laufend: das Volk ist herunter
    assert anzahl(app, "scale_readings", a) == 3                              # Messwerte bleiben bei der Waage
    app.post(f"/api/waagen/{a}/zuordnen", {"colonyId": sieben})   # neu anfangen geht
    assert len(zeitraeume(app, a)) == 1
    assert app.request("DELETE", "/api/waagen_zeitraum/weg")[0] == 404


def test_frueheren_zeitraum_loeschen_laesst_das_volk_auf_der_neuen_waage(app, zwei, uhr):
    a, b, sieben, _ = zwei
    app.post(f"/api/waagen/{b}/zuordnen", {"colonyId": sieben, "wechselVon": a, "allein": True})
    app.delete(f"/api/waagen_zeitraum/{zeitraeume(app, a)[0]['id']}")
    assert zeitraeume(app, a) == [] and scale_von(app, sieben) == b


def test_waage_komplett_loeschen(app, zwei):
    a, b, sieben, acht = zwei; messen(app, a); messen(app, b)
    app.delete(f"/api/waagen_komplett/{a}")
    assert [w["name"] for w in app.get("/api/waagen")] == ["DUO2"] and scale_von(app, sieben) == ""
    assert anzahl(app, "scale_readings", a) == anzahl(app, "scale_periods", a) == 0
    assert anzahl(app, "scale_readings", b) == 3 and scale_von(app, acht) == b
    assert app.request("DELETE", f"/api/waagen_komplett/{a}")[0] == 404


def test_entfernte_waage_spaeter_komplett_loeschen(app, zwei):
    a, *_ = zwei; messen(app, a)
    app.delete(f"/api/scales/{a}"); assert anzahl(app, "scale_readings", a) == 3
    app.delete(f"/api/waagen_komplett/{a}"); assert anzahl(app, "scale_readings", a) == 0


def test_gemerkte_eingriffe_gehen_mit_dem_letzten_zeitraum(app, zwei):
    a, _, sieben, _ = zwei; messen(app, a)
    app.post("/api/entries", {"colonyId": sieben, "date": "2026-05-10", "type": "Sonstiges", "notes": "Honig geerntet"})
    app.delete(f"/api/colonies/{sieben}")
    zahl = lambda: app.db().execute("SELECT COUNT(*) FROM scale_events").fetchone()[0]
    assert zahl() == 1
    app.delete(f"/api/waagen_zeitraum/{zeitraeume(app, a)[0]['id']}"); assert zahl() == 0
