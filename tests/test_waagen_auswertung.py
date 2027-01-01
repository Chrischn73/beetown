"""Auswertung der Stockwaagen je Volk (seit v2.9.90): Spruenge, Schwarmverdacht, Tracht, Futter."""
from datetime import datetime, timedelta

import pytest

from test_waagen import TAG, anlegen, ts, uhr  # noqa: F401  (uhr ist eine Fixture)


class Volk:
    """Volk mit Messreihe: gewicht(t) wird im Takt abgetastet, spruenge = [(zeit, kg)]"""
    def __init__(self, app):
        self.app, (self.ort, self.waage, self.id) = app, anlegen(app)
        con = app.db(); con.execute("UPDATE scale_periods SET fromTs=?", (ts(2026, 1, 1),)); con.commit(); con.close()

    def messen(self, von, bis, tagesgang, spruenge=(), takt=15, start=30.0, waage=None):
        """tagesgang(datum) = Zuwachs des Tages in kg, verteilt auf 9 bis 19 Uhr"""
        con, leer, g, t, zeilen = self.app.db(), (None,) * (len(self.app.server.MESSWERTE) - 7), start, von, []
        offen = sorted(spruenge)
        while t <= bis:
            if 9 <= t.hour < 19: g += tagesgang(t) * takt / 600
            while offen and offen[0][0] <= t: g += offen.pop(0)[1]
            zeilen.append((int(t.timestamp()), None, 15.0, None, None, None, round(g, 3), 4.05) + leer)
            t += timedelta(minutes=takt)
        self.app.server.messwerte_speichern(con, waage or self.waage, zeilen); con.commit(); con.close()
        return g

    def eintrag(self, tag, typ, **mehr): self.app.post("/api/entries", {"colonyId": self.id, "date": tag, "type": typ, **mehr})
    def jahr(self, j=2026): return self.app.get(f"/api/waagen_voelker/{self.id}/auswertung?jahr={j}")
    def auffaellig(self): return [(a["art"], a["tag"], a["kg"]) for a in self.jahr()["auffaellig"]]
    def uebersicht(self): return next(v for v in self.app.get("/api/waagen_voelker") if v["id"] == self.id)


@pytest.fixture
def volk(app): return Volk(app)


@pytest.fixture(autouse=True)
def status_leer(app):
    app.server._waagen_status.clear(); yield; app.server._waagen_status.clear()


D = datetime


def test_sprung_wird_nachgefragt_und_herausgerechnet(app, uhr, volk):
    uhr.jetzt = ts(2026, 6, 20, 23)
    volk.messen(D(2026, 6, 15), D(2026, 6, 20, 23), lambda t: 1.2, [(D(2026, 6, 18, 14), -5.0), (D(2026, 6, 18, 14, 30), -7.0)])
    (art, tag, kg), = volk.auffaellig()
    assert (art, tag) == ("sprung", "2026-06-18") and kg == pytest.approx(-12, abs=0.15)   # in zwei Schritten geerntet: ein Sprung
    assert volk.uebersicht()["hinweise"] == ["Am 18.06. um 14:00 plötzlich 11,9 kg weniger, ohne Eintrag in der Stockkarte. Was war da?"]
    assert app.get("/api/waagen_hinweise") == []          # nur auf der Waagen-Seite
    assert volk.jahr()["saison"]["kg"] == pytest.approx(5 * 1.2, abs=0.2)   # Zuwachs des Erntetags bleibt erhalten
    volk.eintrag("2026-06-18", "Varroa-Zählung")          # aendert das Gewicht nicht, erklaert also nichts
    volk.eintrag("2026-06-18", "Gewichtserfassung")
    assert len(volk.auffaellig()) == 1
    vorher = volk.jahr()["saison"]
    # Tabelle, Kurve und Saison rechnen gleich
    d = app.get(f"/api/waagen_voelker/{volk.id}?von={ts(2026, 3, 1)}&bis={ts(2026, 10, 1)}")
    assert round(sum(t["diff"] or 0 for t in d["tage"]), 1) == vorher["kg"] and d["tage"] == volk.uebersicht()["tage"]
    assert [t["tag"] for t in d["tage"] if t["eingriff"]] == ["2026-06-18"]
    volk.eintrag("2026-06-18", "Sonstiges", notes="Honig geerntet")
    assert volk.auffaellig() == [] and volk.uebersicht()["hinweise"] == [] and volk.jahr()["saison"] == vorher


def test_varroazaehlung_macht_keinen_trachttag_zum_eingriff(app, uhr, volk):
    uhr.jetzt = ts(2026, 6, 18, 23)
    volk.messen(D(2026, 6, 15), D(2026, 6, 18, 23), lambda t: 4.0)
    volk.eintrag("2026-06-17", "Varroa-Zählung")
    assert [t["eingriff"] for t in volk.uebersicht()["tage"]] == [False] * 4


def test_anheben_und_starke_tracht_sind_kein_sprung(app, uhr, volk):
    uhr.jetzt = ts(2026, 5, 20, 23)
    volk.messen(D(2026, 5, 15), D(2026, 5, 17, 23), lambda t: 9.0, [(D(2026, 5, 16, 11), -14.0), (D(2026, 5, 16, 11, 45), 14.0)])
    volk.messen(D(2026, 5, 18), D(2026, 5, 20, 23), lambda t: 12.0, takt=60, start=57.0)   # 1,2 kg je Stunde
    assert volk.auffaellig() == []


@pytest.mark.parametrize("wann,kg,art", [
    (D(2026, 5, 14, 12, 15), -2.3, "schwarm"), (D(2026, 5, 14, 22), -2.3, None), (D(2026, 10, 14, 12), -2.3, None),
    (D(2026, 5, 14, 12), 2.3, None), (D(2026, 5, 14, 12), -0.8, None), (D(2026, 5, 14, 12), -6.0, "sprung")])
def test_schwarmverdacht(app, uhr, volk, wann, kg, art):
    uhr.jetzt = int((wann + timedelta(days=2)).timestamp())
    volk.messen(wann - timedelta(days=3), wann + timedelta(days=1), lambda t: 0.3, [(wann, kg)])
    assert [a[0] for a in volk.auffaellig()] == ([art] if art else [])
    start = app.get("/api/waagen_hinweise")
    assert bool(start) == (art == "schwarm")
    if art == "schwarm":
        assert start[0]["texte"] == ["Schwarmverdacht: am 14.05. um 12:15 plötzlich 2,3 kg weniger, ohne Eintrag in der Stockkarte."]
        volk.eintrag("2026-05-14", "Durchsicht / Kontrolle", notes="Schwarm eingefangen")
        assert app.get("/api/waagen_hinweise") == []
        uhr.jetzt += 30 * TAG
        assert volk.uebersicht()["hinweise"] == []


def test_flugbienen_kommen_abends_zurueck(app, uhr, volk):
    uhr.jetzt = ts(2026, 5, 16)
    volk.messen(D(2026, 5, 12), D(2026, 5, 15), lambda t: 0.0, [(D(2026, 5, 14, 10), -1.4), (D(2026, 5, 14, 18), 1.4)])
    assert volk.auffaellig() == []


def test_trachten(app, uhr, volk):
    uhr.jetzt = ts(2026, 6, 20, 22)
    def zuwachs(t):
        m, d = t.month, t.day
        if m == 4 and 20 <= d <= 30: return 0.1 if d in (24, 25, 26) else 2.0   # drei Tage Regen trennen nicht
        if m == 5 and d in (20, 21): return 3.0                                  # zwei Tage sind keine Tracht
        if m == 6 and d >= 12: return 1.5
        return -0.2
    volk.messen(D(2026, 4, 1), D(2026, 6, 20, 22), zuwachs, takt=60)
    a = volk.jahr()
    assert [(t["von"], t["bis"], t["trachttage"], t["laeuft"]) for t in a["trachten"]] == [
        ("2026-04-20", "2026-04-30", 8, False), ("2026-06-12", "2026-06-20", 9, True)]
    assert a["trachten"][0]["kg"] == pytest.approx(16.3, abs=0.2) and a["saison"]["trachttage"] == 19
    assert a["saison"]["besterKg"] == 3.0 and [m["monat"] for m in a["monate"]] == [4, 5, 6]
    v = volk.uebersicht()
    assert v["tracht"]["von"] == "2026-06-12" and v["futter"]["verbrauch"] is None
    assert app.get("/api/waagen_vergleich") == {"jahr": 2026, "voelker": [{"id": volk.id, **a["saison"]}]}


def test_futter_und_reichweite(app, uhr, volk):
    uhr.jetzt = ts(2026, 12, 31, 12)
    g = volk.messen(D(2026, 11, 1), D(2026, 12, 31, 12), lambda t: -0.05, takt=60, start=33.0)
    f = volk.uebersicht()["futter"]
    assert f["verbrauch"] == pytest.approx(0.05, abs=0.002) and f["vorrat"] is None and f["reichtBis"] == ""
    app.put(f"/api/colonies/{volk.id}", {"leerGewicht": "22"})
    f = volk.uebersicht()["futter"]
    assert f["vorrat"] == pytest.approx(g - 22, abs=0.06) and f["leerGewicht"] == 22
    assert abs((D.fromisoformat(f["reichtBis"]) - D(2026, 12, 31)).days - f["vorrat"] / f["verbrauch"]) < 2
    assert app.get("/api/waagen_hinweise") == []
    app.put(f"/api/colonies/{volk.id}", {"leerGewicht": "26,5"})
    assert app.get("/api/waagen_hinweise")[0]["texte"] == ["Futter knapp: noch etwa 3,5 kg."]
    for falsch in ("", "abc", "-3"):
        app.put(f"/api/colonies/{volk.id}", {"leerGewicht": falsch})
        assert volk.uebersicht()["futter"]["vorrat"] is None
    assert volk.jahr()["saison"]["tage"] == 0 and app.get("/api/waagen_vergleich")["voelker"] == []


def test_waagenwechsel_ist_kein_sprung(app, uhr, volk):
    uhr.jetzt = ts(2026, 6, 20, 22)
    neu = app.post("/api/scales", {"name": "DUO2"})["id"]
    volk.messen(D(2026, 6, 10), D(2026, 6, 14, 12), lambda t: 1.0)
    volk.messen(D(2026, 6, 14, 12, 15), D(2026, 6, 20, 22), lambda t: 1.0, start=42.0, waage=neu)
    app.put(f"/api/colonies/{volk.id}", {"scaleId": neu})
    z = next(z for z in volk.uebersicht()["zeitraeume"] if not z["toTs"])
    app.post(f"/api/waagen_zeitraum/{z['id']}", {"fromTs": ts(2026, 6, 14, 12, 10)})
    a = volk.jahr()
    assert a["auffaellig"] == [] and len(a["trachten"]) == 1 and a["trachten"][0]["von"] == "2026-06-11"


def test_abfragen(app, uhr, volk):
    assert volk.jahr() == {"jahr": 2026, "trachten": [], "auffaellig": [], "monate": [],
                           "saison": {"kg": 0, "tage": 0, "trachttage": 0, "besterTag": "", "besterKg": None}}
    assert app.request("GET", f"/api/waagen/{volk.waage}/auswertung?jahr=2026")[0] == 404
    assert app.request("GET", f"/api/waagen_voelker/{volk.id}/auswertung?jahr=x")[0] == 400


def test_vorrat_mit_leergewicht_aus_dem_setup(app, volk, uhr):
    """Setup statt Handwert: der Vorrat an der Waage nimmt dieselbe Rechnung (seit v3.0.01)."""
    jetzt = datetime.fromtimestamp(app.server.jetzt_ts())
    g = volk.messen(jetzt - timedelta(days=5), jetzt, lambda d: 0)
    s = app.get("/api/beuten")["setups"][0]
    app.put(f"/api/colonies/{volk.id}", {"setupId": s["id"]})
    f = volk.uebersicht()["futter"]; assert f["vorrat"] is None and len(f["fehlt"]) == 8
    for t in app.get("/api/beuten")["teile"]: app.put(f"/api/hive_parts/{t['id']}", {"kg": "1"})
    app.put(f"/api/colonies/{volk.id}", {"gewichtKorrekturen": '[{"kg": 2, "grund": "Stein"}]'})
    f = volk.uebersicht()["futter"]; assert f["leerGewicht"] == 19 and f["vorrat"] == pytest.approx(g - 19, abs=0.06)
