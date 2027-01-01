"""Stockwaagen (seit v2.9.88): Abruf der beelogger-Seite, Archiv, Tageswerte, Backup."""
import importlib.util
import os
import sqlite3
import urllib.error
from datetime import datetime

import pytest

LABELS = ('["Datum","1 [°C]","Aussen-Temperatur [°C]","Luftfeuchte Beute [%]","Luftfeuchte aussen [%]",'
          '"Lichtstärke [lux]","Gewicht [kg]","Spannung Akku [V]","Spannung Solarzelle [V]","Service [s]",'
          '"G [kg]","11 [hPa]","12 [l/m^2]","13 []","Tag+","Tag-","Summe"]')
JETZT = int(datetime(2026, 6, 20, 12, 0).timestamp())
TAG = 86400


def ts(*a): return int(datetime(*a).timestamp())


def seite(werte, labels=LABELS):
    """Seite wie von beelogger_show.php; werte = [(ts, gewicht oder None)]"""
    zeilen = "+".join('"%s,,14.3,,,,%s,4.09,0.00,99,%s,,,15.3,,,%d\\n"' % (
        datetime.fromtimestamp(t).strftime("%Y/%m/%d %H:%M:%S"), *(["" if g is None else f"{g:.3f}"] * 2), t)
        for t, g in werte)
    return f'var BL=new Dygraph(document.getElementById("BL_grafik"),\n  {zeilen},\n//Optionen\n{{\n  labels: {labels},\n  colors: []'


@pytest.fixture
def uhr(app, monkeypatch):
    class Uhr:
        jetzt = JETZT
    monkeypatch.setattr(app.server, "jetzt_ts", lambda: Uhr.jetzt)
    return Uhr


@pytest.fixture
def netz(app, monkeypatch):
    """Ersetzt den Abruf: ansicht -> Seite. abrufe = Liste der geholten Ansichten."""
    class Netz:
        seiten, abrufe = {}, []
    Netz.seiten, Netz.abrufe = {}, []

    def holen(url):
        ansicht = url.split("csvdatei=")[1]
        Netz.abrufe.append(ansicht)
        antwort = Netz.seiten[ansicht]
        if isinstance(antwort, Exception): raise antwort
        return antwort
    monkeypatch.setattr(app.server, "waage_seite_holen", holen)
    return Netz


def anlegen(app):
    ort = app.post("/api/apiaries", {"name": "Waldrand"})["id"]
    waage = app.post("/api/scales", {"name": "DUO1", "url": "https://w.test/D1_2/beelogger_show.php"})["id"]
    volk = app.post("/api/colonies", {"apiaryId": ort, "name": "7", "queenYear": "2025", "queenNr": "12", "scaleId": waage})["id"]
    return ort, waage, volk


def zeitraeume(app, waage):
    return sorted(next(w for w in app.get("/api/waagen") if w["id"] == waage)["zeitraeume"], key=lambda z: z["fromTs"])


def messwerte(app):
    con = app.db()
    try: return [tuple(r) for r in con.execute("SELECT ts,weight FROM scale_readings ORDER BY ts")]
    finally: con.close()


def seit(app, *tag):
    """Alle Zeitraeume beginnen an diesem Tag"""
    con = app.db(); con.execute("UPDATE scale_periods SET fromTs=?", (ts(*tag),)); con.commit(); con.close()


# ---------- Lesen der Seite ----------

def test_seite_lesen(app, uhr):
    z = app.server.waage_seite_lesen(seite([(JETZT - 60, 11.69), (JETZT, None)]))
    erste = dict(zip(app.server.MESSWERT_SPALTEN, z[0]))
    assert erste["ts"] == JETZT - 60 and erste["weight"] == 11.69 and erste["tempOut"] == 14.3
    assert erste["battery"] == 4.09 and erste["solar"] == 0 and erste["service"] == 99
    assert erste["aux3"] == 15.3 and erste["tempHive"] is None
    assert z[1][app.server.MESSWERT_SPALTEN.index("weight")] is None


def test_falscher_aufbau_wird_abgelehnt(app, uhr):
    lesen = app.server.waage_seite_lesen
    for falsch, text in [("<html>Login</html>", "keine beelogger-Waage"),
                         (seite([(JETZT, 1)], LABELS.replace("Gewicht [kg]", "Druck [hPa]")), "geändert"),
                         (seite([(JETZT, 1)], LABELS.replace("Spannung Akku [V]", "D_2 [kg]")), "zwei Waagen"),
                         (seite([(JETZT, 1)]).replace(",4.09", ""), None)]:
        if text is None:
            continue
        with pytest.raises(ValueError, match=text): lesen(falsch)
    kurz = seite([(JETZT, 1)]).replace(",99,1.000,,,15.3,,,", ",")
    with pytest.raises(ValueError, match="Messwerte"): lesen(kurz)


def test_uhr_des_loggers_auf_2000(app, uhr):
    assert app.server.waage_seite_lesen(seite([(ts(2000, 1, 1, 12), 5.0), (JETZT + 9 * TAG, 5.0)])) == []


def test_adresse(app):
    f = app.server.waage_adresse
    assert f("w.test/D1/beelogger_show.php?csvdatei=x", "week.csv") == "http://w.test/D1/beelogger_show.php?csvdatei=week.csv"
    assert f("https://w.test/D1/", "month.csv") == "https://w.test/D1/beelogger_show.php?csvdatei=month.csv"
    for falsch in ("file:///etc/passwd", "javascript://x", ""):
        with pytest.raises(ValueError): f(falsch, "week.csv")


# ---------- Abruf ----------

def test_abruf_und_luecke(app, uhr, netz):
    _, waage, _ = anlegen(app)
    netz.seiten["beelogger.csv"] = seite([(JETZT - 3 * TAG, 20.0), (JETZT - 2 * TAG, 21.0)])
    assert app.post(f"/api/waagen/{waage}/abrufen") == {"neu": 2, "fehler": ""}
    assert netz.abrufe == ["beelogger.csv"]
    # Normalfall: Woche reicht, ein Ausreisser wurde auf der Seite berichtigt
    netz.abrufe.clear()
    netz.seiten["week.csv"] = seite([(JETZT - 2 * TAG, 21.5), (JETZT - TAG, 22.0)])
    assert app.post(f"/api/waagen/{waage}/abrufen")["neu"] == 1
    assert netz.abrufe == ["week.csv"]
    assert [g for _, g in messwerte(app)] == [20.0, 21.5, 22.0]
    # BeeTown war lange aus: Woche reicht nicht zurueck, Monat schon
    netz.abrufe.clear()
    netz.seiten["week.csv"] = seite([(JETZT + TAG, 30.0)])
    netz.seiten["month.csv"] = seite([(JETZT - TAG, 22.0), (JETZT, 25.0), (JETZT + TAG, 30.0)])
    assert app.post(f"/api/waagen/{waage}/abrufen")["neu"] == 2
    assert netz.abrufe == ["week.csv", "month.csv"]


def test_fehler_einer_waage_haelt_andere_nicht_auf(app, uhr, netz, monkeypatch):
    a = app.post("/api/scales", {"name": "A", "url": "https://a.test/"})["id"]
    b = app.post("/api/scales", {"name": "B", "url": "https://b.test/"})["id"]
    c = app.post("/api/scales", {"name": "C", "url": ""})["id"]

    def holen(url):
        if "a.test" in url: raise urllib.error.URLError("weg")
        return seite([(JETZT, 12.0)])
    monkeypatch.setattr(app.server, "waage_seite_holen", holen)
    assert app.server.waagen_abrufen() == 1
    w = {x["id"]: x for x in app.get("/api/waagen")}
    assert "nicht erreichbar" in w[a]["fehler"] and w[b]["fehler"] == "" and w[b]["gewicht"]["weight"] == 12.0
    assert w[c]["fehler"] == "" and w[c]["abgerufen"] == ""


# ---------- Archiv ----------

def test_zeitraum_bei_umzug_umbenennen_archiv(app, uhr):
    ort, waage, volk = anlegen(app)
    z = zeitraeume(app, waage)
    assert len(z) == 1 and (z[0]["colonyName"], z[0]["apiaryName"], z[0]["queenNr"], z[0]["toTs"]) == ("7", "Waldrand", "12", 0)
    uhr.jetzt += 10 * TAG
    app.put(f"/api/colonies/{volk}", {"name": "7 neu"})
    app.put(f"/api/apiaries/{ort}", {"name": "Waldrand Süd"})
    z = zeitraeume(app, waage)
    assert len(z) == 1 and (z[0]["colonyName"], z[0]["apiaryName"]) == ("7 neu", "Waldrand Süd")
    # Umzug: neuer Zeitraum, der alte behaelt seinen Standort
    ort2 = app.post("/api/apiaries", {"name": "Raps"})["id"]
    app.post(f"/api/colonies/{volk}/move", {"apiaryId": ort2})
    z = zeitraeume(app, waage)
    assert [(x["apiaryName"], x["toTs"]) for x in z] == [("Waldrand Süd", uhr.jetzt), ("Raps", 0)]
    # andere Koenigin
    uhr.jetzt += 10 * TAG
    app.put(f"/api/colonies/{volk}", {"queenYear": "2026", "queenNr": "3"})
    assert [x["queenNr"] for x in zeitraeume(app, waage)] == ["12", "12", "3"]
    # Archivieren beendet den Zeitraum unter dem normalen Namen, Loeschen aendert nichts mehr
    uhr.jetzt += 10 * TAG
    app.post(f"/api/colonies/{volk}/archive")
    z = zeitraeume(app, waage)
    assert z[-1]["toTs"] == uhr.jetzt and z[-1]["colonyName"] == "7 neu"
    app.delete(f"/api/colonies/{volk}")
    assert zeitraeume(app, waage) == z


def test_waage_an_zwei_voelkern(app, uhr):
    ort, waage, _ = anlegen(app)
    v2 = app.post("/api/colonies", {"apiaryId": ort, "name": "8"})["id"]
    app.post("/api/colonies/bulk-update", {"ids": [v2], "fields": {"scaleId": waage}})
    assert {z["colonyName"] for z in zeitraeume(app, waage) if not z["toTs"]} == {"7", "8"}


def test_vertipper_hinterlaesst_keinen_zeitraum(app, uhr):
    _, waage, volk = anlegen(app)
    uhr.jetzt += 60
    app.put(f"/api/colonies/{volk}", {"scaleId": ""})
    assert zeitraeume(app, waage) == []


def test_beginn_von_hand(app, uhr):
    ort, waage, volk = anlegen(app)
    uhr.jetzt += 10 * TAG
    app.put(f"/api/colonies/{volk}", {"scaleId": ""})
    v2 = app.post("/api/colonies", {"apiaryId": ort, "name": "8", "scaleId": waage})["id"]
    assert v2
    alt, neu = zeitraeume(app, waage)
    frueher = uhr.jetzt - 3 * TAG
    app.post(f"/api/waagen_zeitraum/{neu['id']}", {"fromTs": frueher})
    alt2, neu2 = zeitraeume(app, waage)
    assert alt2["toTs"] == frueher and neu2["fromTs"] == frueher and neu2["toTs"] == 0
    for falsch in ({"fromTs": uhr.jetzt + TAG}, {"fromTs": 0}):
        assert app.request("POST", f"/api/waagen_zeitraum/{neu['id']}", falsch)[0] == 400
    assert app.request("POST", f"/api/waagen_zeitraum/{alt['id']}", {"fromTs": frueher, "toTs": frueher})[0] == 400


def test_geloeschtes_volk_behaelt_eingriffe(app, uhr):
    _, waage, volk = anlegen(app)
    uhr.jetzt += 5 * TAG
    app.post("/api/entries", {"colonyId": volk, "date": "2026-06-22", "type": "Fütterung", "notes": "abends",
                              "obs_extra": {"fuetterType": "Sirup", "fuetterMenge": "2.5"}, "entryHrNr": "4"})
    app.post("/api/entries", {"colonyId": volk, "date": "2026-05-01", "type": "Sonstiges"})   # vor der Waage
    pfad = f"/api/waagen/{waage}?von={JETZT - 90 * TAG}&bis={JETZT + 30 * TAG}"
    vorher = app.get(pfad)["ereignisse"]
    assert vorher == [{"tag": "2026-06-22", "volk": "7", "text": "Fütterung 2,5 L Sirup · Honigraum 4 aufgesetzt · abends"}]
    app.delete(f"/api/colonies/{volk}")
    assert app.get(pfad)["ereignisse"] == vorher


def test_geloeschte_waage_bleibt_im_archiv(app, uhr, netz):
    _, waage, _ = anlegen(app)
    netz.seiten["beelogger.csv"] = seite([(JETZT, 20.0)])
    app.post(f"/api/waagen/{waage}/abrufen")
    uhr.jetzt += TAG
    app.delete(f"/api/scales/{waage}")
    assert app.get("/api/scales") == []
    w = app.get("/api/waagen")[0]
    assert w["deletedAt"] and w["name"] == "DUO1" and w["zeitraeume"][0]["toTs"] == uhr.jetzt
    assert len(messwerte(app)) == 1
    # ohne Messwerte verschwindet sie ganz
    leer = app.post("/api/scales", {"name": "leer"})["id"]
    app.delete(f"/api/scales/{leer}")
    assert [x["id"] for x in app.get("/api/waagen")] == [waage]


# ---------- Auswertung ----------

def test_tageszuwachs(app, uhr, netz):
    _, waage, volk = anlegen(app)
    seit(app, 2026, 6, 1)
    netz.seiten["beelogger.csv"] = seite([
        (ts(2026, 6, 15, 12), 28.0), (ts(2026, 6, 15, 23, 45), 30.0),
        (ts(2026, 6, 16, 14), 29.0), (ts(2026, 6, 16, 23, 45), 32.5), (ts(2026, 6, 16, 23, 55), None),
        # 17.6. fehlt: am 18. kein Zuwachs, statt zwei Tage als einen auszugeben
        (ts(2026, 6, 18, 23, 45), 35.0), (ts(2026, 6, 19, 23, 45), 34.25), (ts(2026, 6, 20, 11), 34.75)])
    app.post(f"/api/waagen/{waage}/abrufen")
    erwartet = {"2026-06-15": None, "2026-06-16": 2.5, "2026-06-18": None, "2026-06-19": -0.75, "2026-06-20": 0.5}
    assert {t["tag"]: t["diff"] for t in app.get("/api/waagen_voelker?tage=30")[0]["tage"]} == erwartet
    # Der erste angezeigte Tag kennt seinen Vortag trotzdem
    kurz = app.get("/api/waagen_voelker?tage=2")[0]["tage"]
    assert [(t["tag"], t["diff"]) for t in kurz] == [("2026-06-19", -0.75), ("2026-06-20", 0.5)]
    d = app.get(f"/api/waagen/{waage}?von={ts(2026, 6, 16)}&bis={ts(2026, 6, 17)}")
    assert [(t["tag"], t["diff"]) for t in d["tage"]] == [("2026-06-16", 2.5)] and len(d["punkte"]) == 3
    for falsch in ("von=5&bis=5", "von=x&bis=9", ""):
        assert app.request("GET", f"/api/waagen/{waage}?{falsch}")[0] == 400
        assert app.request("GET", f"/api/waagen_voelker/{volk}?{falsch}")[0] == 400


def test_eingriff_zaehlt_nicht_als_zuwachs(app, uhr, netz):
    _, waage, volk = anlegen(app)
    seit(app, 2026, 6, 1)
    netz.seiten["beelogger.csv"] = seite([(ts(2026, 6, d, 23), g) for d, g in
                                         ((14, 30.0), (15, 38.0), (16, 38.5), (17, 42.5), (18, 24.5))])
    app.post(f"/api/waagen/{waage}/abrufen")
    for tag in ("2026-06-15", "2026-06-16"):   # 17. und 18.: Sprung ohne Eintrag bleibt sichtbar
        app.post("/api/entries", {"colonyId": volk, "date": tag, "type": "Sonstiges"})
    erwartet = {"2026-06-14": False, "2026-06-15": True, "2026-06-16": False, "2026-06-17": False, "2026-06-18": False}
    assert {t["tag"]: t["eingriff"] for t in app.get("/api/waagen_voelker")[0]["tage"]} == erwartet
    d = app.get(f"/api/waagen/{waage}?von={ts(2026, 6, 14)}&bis={ts(2026, 6, 19)}")
    assert {t["tag"]: t["eingriff"] for t in d["tage"]} == erwartet


def test_volk_behaelt_seine_reihe_beim_waagenwechsel(app, uhr):
    ort, duo1, volk = anlegen(app)
    seit(app, 2026, 6, 10)
    duo2 = app.post("/api/scales", {"name": "DUO2"})["id"]
    con = app.db()
    leer = (None,) * (len(app.server.MESSWERTE) - 6)
    def werte(sid, *w): app.server.messwerte_speichern(
        con, sid, [(ts(2026, 6, d, h), None, 10.0, None, None, None, g) + leer for d, h, g in w])
    # Auf DUO1 stand vorher ein Pruefgewicht, auf DUO2 auch. DUO2 zeigt 1,5 kg mehr an.
    werte(duo1, (9, 23, 11.7), (17, 23, 30.0), (18, 23, 31.0), (19, 10, 31.2), (20, 23, 0.1))
    werte(duo2, (18, 23, 11.7), (19, 9, 11.7), (19, 23, 33.5), (20, 23, 34.25), (21, 23, 34.5))
    con.commit(); con.close()
    # Gewechselt am 19. mittags, eingetragen erst am 21.
    uhr.jetzt = ts(2026, 6, 21, 23, 30)
    app.put(f"/api/colonies/{volk}", {"scaleId": duo2})
    neu = zeitraeume(app, duo2)[0]
    app.post(f"/api/waagen_zeitraum/{neu['id']}", {"fromTs": ts(2026, 6, 19, 12)})
    assert zeitraeume(app, duo1)[0]["toTs"] == ts(2026, 6, 19, 12)   # die alte Waage endet mit

    v, = app.get("/api/waagen_voelker?tage=30")
    assert (v["name"], v["scaleName"], v["gewicht"]["weight"]) == ("7", "DUO2", 34.5)
    erwartet = [("2026-06-17", None), ("2026-06-18", 1.0), ("2026-06-19", None), ("2026-06-20", 0.75), ("2026-06-21", 0.25)]
    assert [(t["tag"], t["diff"]) for t in v["tage"]] == erwartet
    d = app.get(f"/api/waagen_voelker/{volk}?von={ts(2026, 6, 1)}&bis={ts(2026, 6, 30)}")
    assert [p[1] for p in d["punkte"]] == [30.0, 31.0, 31.2, None, 33.5, 34.25, 34.5]
    assert [(t["tag"], t["diff"]) for t in d["tage"]] == erwartet and d["messwerte"]["anzahl"] == 6
    assert d["ereignisse"] == [{"tag": "2026-06-19", "volk": "", "text": "Waagenwechsel: DUO1 → DUO2"}]
    zeilen = app.request("GET", f"/api/waagen_voelker/{volk}/export.csv?jahr=2026")[1].decode("utf-8-sig").strip().split("\r\n")
    assert len(zeilen) == 7 and '"DUO1";31,2;' in zeilen[3] and '"DUO2";33,5;' in zeilen[4]

    # Umzug und neue Koenigin trennen die Reihe nicht, ohne Waage bleibt das Volk erhalten
    app.post(f"/api/colonies/{volk}/move", {"apiaryId": app.post("/api/apiaries", {"name": "Raps"})["id"]})
    assert app.get("/api/waagen_voelker?tage=30")[0]["tage"] == v["tage"]
    uhr.jetzt += TAG
    app.put(f"/api/colonies/{volk}", {"scaleId": ""})
    ohne, = app.get("/api/waagen_voelker?tage=30")
    assert ohne["scaleId"] == "" and ohne["tage"] == v["tage"]
    app.delete(f"/api/colonies/{volk}")
    assert app.get("/api/waagen_voelker?tage=30")[0]["tage"] == v["tage"]
    assert app.request("GET", "/api/waagen_voelker/gibtsnicht?von=1&bis=2")[0] == 404


def test_waage_ohne_volk_fehlt_bei_den_voelkern(app, uhr, netz):
    waage = app.post("/api/scales", {"name": "frei", "url": "https://w.test/"})["id"]
    netz.seiten["beelogger.csv"] = seite([(JETZT, 11.7)])
    app.post(f"/api/waagen/{waage}/abrufen")
    assert app.get("/api/waagen_voelker") == [] and app.get("/api/waagen")[0]["gewicht"]["weight"] == 11.7


def test_langer_zeitraum_wird_zusammengefasst(app, uhr):
    _, waage, _ = anlegen(app)
    con = app.db()
    leer = (None,) * (len(app.server.MESSWERTE) - 6)
    app.server.messwerte_speichern(con, waage, [
        (JETZT - i * 900, None, 10.0, None, None, None, 20.0) + leer for i in range(35000)])
    con.commit(); con.close()
    d = app.get(f"/api/waagen/{waage}?von={JETZT - 365 * TAG}&bis={JETZT + 1}")
    assert 600 < len(d["punkte"]) <= 702 and d["punkte"][-1][0] == JETZT and d["messwerte"]["anzahl"] == 35000


def test_csv_export(app, uhr, netz):
    ort, waage, volk = anlegen(app)
    app.put(f"/api/colonies/{volk}", {"name": "=7"})
    netz.seiten["beelogger.csv"] = seite([(JETZT - TAG, 20.5), (JETZT + 60, 21.25)])
    app.post(f"/api/waagen/{waage}/abrufen")
    status, daten, kopf = app.request("GET", f"/api/waagen/{waage}/export.csv?jahr=2026")
    zeilen = daten.decode("utf-8-sig").strip().split("\r\n")
    assert status == 200 and "DUO1-2026.csv" in kopf["Content-Disposition"] and len(zeilen) == 3
    assert zeilen[1].startswith('19.06.2026 12:00;"";"";"";"";"DUO1";20,5;14,3;')   # noch ohne Volk
    assert zeilen[2].startswith('20.06.2026 12:01;"\'=7";"Waldrand";"2025";"12";"DUO1";21,25;14,3;')
    assert all(z.count(";") == zeilen[0].count(";") for z in zeilen)
    assert app.request("GET", f"/api/waagen/{waage}/export.csv?jahr=abc")[0] == 400


# ---------- Waagentyp und Hinweise ----------

def eintragen(app, waage, *werte):
    """werte = (ts, gewicht, akku)"""
    con = app.db()
    leer = (None,) * (len(app.server.MESSWERTE) - 7)
    app.server.messwerte_speichern(con, waage, [(t, None, 10.0, None, None, None, g, a) + leer for t, g, a in werte])
    con.commit(); con.close()


def abgerufen(app, waage, fehler=""): app.server._waagen_status[waage] = {"zeit": "x", "fehler": fehler}


@pytest.fixture(autouse=True)
def status_leer(app):
    app.server._waagen_status.clear(); yield; app.server._waagen_status.clear()


def hinweise(app, waage):
    w = next(x for x in app.get("/api/waagen") if x["id"] == waage)
    return w["hinweise"]


def test_stumm_mit_gewicht_nach_einem_tag_leer_nach_acht(app, uhr):
    _, waage, _ = anlegen(app)
    abgerufen(app, waage)
    assert hinweise(app, waage) == [] and app.get("/api/waagen_hinweise") == []   # noch nie Messwerte
    for gewicht, grenze in ((30.0, TAG), (None, 8 * TAG)):
        eintragen(app, waage, (JETZT, gewicht, 4.08))
        uhr.jetzt = JETZT + grenze
        assert hinweise(app, waage) == []
        uhr.jetzt += 1
        text = "Seit 20.06.2026 12:00 keine Daten."
        assert hinweise(app, waage) == [text]
        assert app.get("/api/waagen_hinweise") == [{"waage": "DUO1", "voelker": ["7"], "texte": [text]}]
        assert app.get("/api/waagen_voelker")[0]["hinweise"] == [text]
    eintragen(app, waage, (uhr.jetzt, None, 4.08))   # Lebenszeichen: Hinweis verschwindet
    assert hinweise(app, waage) == []


def test_stumm_erst_nach_einem_abruf_und_mit_serverfehler(app, uhr):
    _, waage, _ = anlegen(app)
    eintragen(app, waage, (JETZT, 30.0, 4.08))
    uhr.jetzt += 2 * TAG
    assert hinweise(app, waage) == []   # BeeTown gerade erst gestartet, noch nichts abgerufen
    abgerufen(app, waage, "Der Waagen-Server ist nicht erreichbar")
    assert hinweise(app, waage) == ["Seit 20.06.2026 12:00 keine Daten. Der Waagen-Server ist nicht erreichbar."]
    uhr.jetzt = JETZT + 60   # kurzer Ausfall: auf der Seite ja, auf der Startseite nein
    assert hinweise(app, waage) == ["Der Waagen-Server ist nicht erreichbar"]
    assert app.get("/api/waagen_hinweise") == []


def test_akku_schwach(app, uhr):
    _, waage, _ = anlegen(app)
    for akku, text in ((3.85, []), (3.84, ["Akku schwach: 3,84 V. Unter 3,75 V sendet die Waage nicht mehr."]),
                       (7.60, []), (7.52, ["Akku schwach: 7,52 V. Unter 7,50 V sendet die Waage nicht mehr."])):
        eintragen(app, waage, (JETZT, 30.0, akku))
        assert hinweise(app, waage) == text
    assert app.get("/api/waagen_hinweise")[0]["texte"] == text
    # Ausreisser in beide Richtungen aendern nichts, Werte vom Vortag zaehlen nicht
    eintragen(app, waage, (JETZT - 2 * TAG, 30.0, 3.7), (JETZT - 7200, 30.0, 4.07), (JETZT - 3600, 30.0, 4.07), (JETZT, 30.0, 3.1))
    assert hinweise(app, waage) == []
    eintragen(app, waage, (JETZT - 3600, 30.0, 3.8), (JETZT - 7200, 30.0, 3.8), (JETZT, 30.0, 5.85))
    assert hinweise(app, waage)[0].startswith("Akku schwach: 3,80 V")
    eintragen(app, waage, *((JETZT - i * 3600, 30.0, None) for i in range(3)))
    assert hinweise(app, waage) == []


def test_waage_ohne_volk_und_geloeschte_warnen_nicht_auf_der_startseite(app, uhr):
    _, waage, volk = anlegen(app)
    eintragen(app, waage, (JETZT, 30.0, 3.8))
    abgerufen(app, waage)
    uhr.jetzt += 2 * TAG
    assert len(app.get("/api/waagen_hinweise")[0]["texte"]) == 2
    app.put(f"/api/colonies/{volk}", {"scaleId": ""})
    assert app.get("/api/waagen_hinweise") == [] and len(hinweise(app, waage)) == 2
    app.delete(f"/api/scales/{waage}")
    assert hinweise(app, waage) == []


def test_waagentyp(app, uhr, netz):
    waage = app.post("/api/scales", {"name": "A", "url": "https://a.test/"})["id"]
    assert app.get("/api/scales")[0]["typ"] == "beelogger"
    app.put(f"/api/scales/{waage}", {"name": "A", "url": "https://a.test/", "typ": "andere"})
    netz.seiten["beelogger.csv"] = seite([(JETZT, 12.0)])
    assert "kennt BeeTown nicht" in app.post(f"/api/waagen/{waage}/abrufen")["fehler"] and netz.abrufe == []
    assert hinweise(app, waage) == ["Diesen Waagentyp kennt BeeTown nicht"]
    # fehlt der Typ in einem aelteren Backup, ist es eine beelogger-Waage
    sicherung = app.get("/api/backup")
    del sicherung["scales"][0]["typ"]
    app.post("/api/restore", sicherung)
    assert app.get("/api/scales")[0]["typ"] == "beelogger"


def test_typ_wird_in_alter_datenbank_ergaenzt(app, uhr):
    app.post("/api/scales", {"name": "alt"})
    con = app.db(); con.execute("ALTER TABLE scales DROP COLUMN typ"); con.commit(); con.close()
    app.server.init_db()
    assert app.get("/api/scales")[0]["typ"] == "beelogger"


# ---------- Backup ----------

def test_zip_backup_mit_messwerten(app, uhr, netz, request):
    _, waage, _ = anlegen(app)
    netz.seiten["beelogger.csv"] = seite([(JETZT - TAG, 20.5), (JETZT, None)])
    app.post(f"/api/waagen/{waage}/abrufen")
    vorher, zr = messwerte(app), zeitraeume(app, waage)
    paket = app.request("GET", "/api/backup?format=zip")[1]
    nur_daten = app.request("GET", "/api/backup")[1]
    ziel = request.getfixturevalue("zweite_app")
    ziel.json("POST", "/api/restore", raw=paket, content_type="application/zip")
    assert messwerte(ziel) == vorher and zeitraeume(ziel, waage) == zr
    # JSON kennt keine Messwerte und darf die vorhandenen nicht loeschen
    ziel.json("POST", "/api/restore", raw=nur_daten)
    assert messwerte(ziel) == vorher and zeitraeume(ziel, waage) == zr


def test_messwerte_allein_loesen_kein_taegliches_backup(app, tmp_path):
    pfad = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "setup", "imkerei-backup-fingerprint.py")
    spec = importlib.util.spec_from_file_location("fp", pfad)
    fp = importlib.util.module_from_spec(spec); spec.loader.exec_module(fp)
    import hashlib

    def abdruck():
        h = hashlib.sha256(); fp.hash_db(h, os.path.join(app.datadir, "app.db")); return h.hexdigest()

    def messwert(t):
        con = sqlite3.connect(os.path.join(app.datadir, "app.db"))
        con.execute("INSERT INTO scale_readings(scaleId,ts,weight) VALUES('w',?,1)", (t,)); con.commit(); con.close()
    woche = 7 * TAG
    messwert(2900 * woche + 10); a = abdruck()
    messwert(2900 * woche + 3 * TAG); assert abdruck() == a
    messwert(2901 * woche + 1); assert abdruck() != a
