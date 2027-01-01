"""Beutengewichte (seit v3.0.01): Teile, Standardsetups, Korrekturen, Leergewicht und Futter je Volk."""
import json

import pytest


@pytest.fixture
def b(app): return Beuten(app)


class Beuten:
    def __init__(self, app):
        self.app = app
        self.ort = app.post("/api/apiaries", {"name": "Waldrand"})["id"]

    def alles(self): return self.app.get("/api/beuten")
    def setup(self, name="12er Dadant"): return next(s for s in self.alles()["setups"] if s["name"] == name)
    def teil(self, gruppe, name): return next(t["id"] for t in self.alles()["teile"] if (t["gruppe"], t["name"]) == (gruppe, name))

    def volk(self, **mehr):
        return self.app.post("/api/colonies", {"apiaryId": self.ort, "name": "Volk 1", **mehr})["id"]

    def stand(self, vid): return next(v for v in self.alles()["voelker"] if v["id"] == vid)
    def leer(self, vid): return self.stand(vid)["leer"]

    def wiegen(self, kg=1.0):
        """Alle Teile gleich schwer: dann ist das Leergewicht die Stueckzahl mal kg"""
        for t in self.alles()["teile"]: self.app.put(f"/api/hive_parts/{t['id']}", {"kg": str(kg)})

    def fehler(self, methode, pfad, body):
        status, daten, _ = self.app.request(methode, pfad, body)
        assert status == 400, (status, daten); return json.loads(daten)["error"]


def test_startbestand_ohne_erfundene_gewichte(b):
    d = b.alles()
    assert len(d["teile"]) == 16 and all(t["kg"] == "" for t in d["teile"])
    assert [s["name"] for s in d["setups"]] == ["10er Dadant", "12er Dadant"]
    s = b.setup()
    assert s["kg"] is None and s["kgHr"] is None and len(s["fehlt"]) == 10
    namen = {t["id"]: t["name"] for t in d["teile"]}
    assert {namen[x["teilId"]]: x["anzahl"] for x in s["teile"]} == {
        "Boden": 1, "Brutraum": 1, "Varroaschieber": 1, "Varroaschieber Anflugbrett": 1, "Innendeckel": 1,
        "Deckel": 1, "BR Rähmchen ausgebaut": 12, "Bienen und Brut (geschätzt)": 1}


def test_leergewicht_aus_setup_und_honigraeumen(b):
    vid = b.volk(setupId=b.setup()["id"])
    assert b.leer(vid)["kg"] is None and len(b.leer(vid)["fehlt"]) == 8   # ohne Honigraum zaehlen dessen Teile nicht
    b.wiegen()
    assert b.leer(vid)["kg"] == 19                                        # 7 Einzelteile + 12 Raehmchen
    b.app.put(f"/api/colonies/{vid}", {"honigRaeume": json.dumps([{"nr": "1", "date": "2026-05-01"}, {"nr": "2", "date": "2026-06-01"}])})
    assert b.leer(vid)["kg"] == 19 + 2 * 13 and b.leer(vid)["honigraeume"] == 2
    b.app.put(f"/api/hive_parts/{b.teil('12er Dadant', 'Boden')}", {"kg": "3,5"})   # wirkt sofort bei allen
    assert b.leer(vid)["kg"] == 47.5


def test_null_ist_gewogen_leer_nicht(b):
    vid = b.volk(setupId=b.setup()["id"]); b.wiegen()
    bienen = b.teil("Volk", "Bienen und Brut (geschätzt)")
    b.app.put(f"/api/hive_parts/{bienen}", {"kg": "0"}); assert b.leer(vid)["kg"] == 18
    b.app.put(f"/api/hive_parts/{bienen}", {"kg": ""})
    assert b.leer(vid)["kg"] is None and b.leer(vid)["fehlt"] == ["Volk: Bienen und Brut (geschätzt)"]


def test_abweichung_nur_fuer_ein_volk(b):
    s = b.setup(); b.wiegen()
    eins, zwei = b.volk(setupId=s["id"]), b.volk(setupId=s["id"])
    teile = s["teile"] + [{"teilId": b.teil("Rähmchen", "BR Rähmchen mit MW"), "anzahl": 2}]
    b.app.put(f"/api/colonies/{eins}", {"beuteTeile": json.dumps(teile)})
    assert (b.leer(eins)["kg"], b.leer(eins)["abweichend"]) == (21, True)
    assert (b.leer(zwei)["kg"], b.leer(zwei)["abweichend"]) == (19, False)
    b.app.put(f"/api/colonies/{eins}", {"setupId": s["id"], "name": "Neu"})   # gleiches Setup: bleibt angepasst
    assert b.leer(eins)["kg"] == 21
    b.app.put(f"/api/colonies/{eins}", {"setupId": b.setup("10er Dadant")["id"]})
    assert (b.leer(eins)["kg"], b.leer(eins)["abweichend"]) == (17, False)


def test_korrektur_mit_begruendung(b):
    vid = b.volk(setupId=b.setup()["id"]); b.wiegen()
    k = [{"kg": 4.5, "grund": "Stein auf dem Deckel", "datum": "2027-01-01"}, {"kg": -0.5, "grund": "Boden ohne Gitter", "datum": "2027-01-01"}]
    b.app.put(f"/api/colonies/{vid}", {"gewichtKorrekturen": json.dumps(k)})
    assert b.leer(vid)["kg"] == 23 and b.leer(vid)["korrektur"] == 4 and b.stand(vid)["korrekturen"] == k
    b.app.put(f"/api/colonies/{vid}", {"leerGewicht": "30"})                  # gilt auch beim Wert von Hand
    assert b.leer(vid)["kg"] == 34 and b.leer(vid)["quelle"] == "hand"
    b.app.put(f"/api/colonies/{vid}", {"setupId": b.setup("10er Dadant")["id"], "leerGewicht": ""})
    assert b.leer(vid)["kg"] == 21                                            # Setup-Wechsel laesst sie stehen
    for falsch in ({"kg": 2, "grund": " "}, {"kg": 0, "grund": "x"}, {"kg": "viel", "grund": "x"}, {"kg": 900, "grund": "x"}):
        b.fehler("PUT", f"/api/colonies/{vid}", {"gewichtKorrekturen": json.dumps([falsch])})
    assert "begründen" in b.fehler("PUT", f"/api/colonies/{vid}", {"gewichtKorrekturen": json.dumps([{"kg": 2}])})
    assert b.stand(vid)["korrekturen"] == k


def test_mehrere_voelker_auf_einmal(b):
    b.wiegen(); ids = [b.volk() for _ in range(3)]
    assert b.leer(ids[0])["kg"] is None and b.leer(ids[0])["quelle"] == ""
    b.app.post("/api/colonies/bulk-update", {"ids": ids[:2], "fields": {"setupId": b.setup()["id"]}})
    assert [b.leer(i)["kg"] for i in ids] == [19, 19, None] and b.setup()["voelker"] == 2
    b.app.put(f"/api/colonies/{ids[0]}", {"beuteTeile": json.dumps(b.setup()["teile"][:1])})
    b.app.post("/api/colonies/bulk-update", {"ids": ids, "fields": {"setupId": b.setup()["id"]}})
    assert [b.leer(i)["kg"] for i in ids] == [1, 19, 19]                      # gleiches Setup: Anpassung bleibt
    b.app.post("/api/colonies/bulk-update", {"ids": ids, "fields": {"setupId": b.setup("10er Dadant")["id"]}})
    assert [b.leer(i)["kg"] for i in ids] == [17, 17, 17]
    b.fehler("POST", "/api/colonies/bulk-update", {"ids": ids, "fields": {"setupId": "gibtsnicht"}})


def test_eigene_teile_und_setups(b):
    teil = b.app.post("/api/hive_parts", {"gruppe": "Zubehör", "name": "Spanngurt", "kg": "0,3"})["id"]
    assert b.alles()["teile"][-1]["id"] == teil
    sid = b.app.post("/api/hive_setups", {"name": "Ableger", "teile": json.dumps([{"teilId": teil, "anzahl": 2}])})["id"]
    vid = b.volk(setupId=sid); assert b.leer(vid)["kg"] == 0.6
    for body in ({"name": " "}, {"name": "x", "kg": "-1"}, {"name": "x", "kg": "abc"}, {"name": "x", "kg": "nan"}, {"name": "x", "kg": "201"}):
        b.fehler("POST", "/api/hive_parts", body)
    for teile in ("kaputt", "{}", "[1]", json.dumps([{"teilId": teil, "anzahl": 0}]), json.dumps([{"teilId": teil, "anzahl": 1.5}])):
        b.fehler("PUT", f"/api/hive_setups/{sid}", {"teile": teile})
    assert b.leer(vid)["kg"] == 0.6


def test_loeschen_raeumt_auf(b):
    s = b.setup(); b.wiegen(); vid = b.volk(setupId=s["id"])
    b.app.put(f"/api/colonies/{vid}", {"beuteTeile": json.dumps(s["teile"][:3])})
    b.app.delete(f"/api/hive_parts/{s['teile'][0]['teilId']}")
    assert len(b.setup()["teile"]) == 7 and b.leer(vid)["kg"] == 2
    b.app.delete(f"/api/hive_setups/{s['id']}")
    st = b.stand(vid); assert (st["setupId"], st["beuteTeile"], st["leer"]["kg"]) == ("", [], None)


def test_futter_aus_wiegung_von_hand(b):
    b.wiegen(); vid = b.volk(setupId=b.setup()["id"], currentWeight="31.5", currentWeightDate="2026-10-01")
    assert (b.stand(vid)["vorrat"], b.stand(vid)["gewogen"]) == (12.5, "2026-10-01")
    # erst nach dem Wiegen aufgesetzt: aendert das Leergewicht, aber nicht das Futter von damals
    b.app.put(f"/api/colonies/{vid}", {"honigRaeume": json.dumps([{"nr": "1", "date": "2026-12-01"}])})
    assert b.leer(vid)["kg"] == 32 and b.stand(vid)["vorrat"] == 12.5
    b.app.put(f"/api/colonies/{vid}", {"currentWeight": "15"}); assert b.stand(vid)["vorrat"] == -4
    b.app.put(f"/api/colonies/{vid}", {"currentWeight": ""}); assert b.stand(vid)["vorrat"] is None


def test_kaputter_text_legt_die_seite_nicht_lahm(b):
    vid = b.volk(setupId=b.setup()["id"])
    con = b.app.db(); con.execute("UPDATE colonies SET honigRaeume='{',beuteTeile='x',gewichtKorrekturen='[1]'")
    con.commit(); con.close()
    assert b.leer(vid)["kg"] is None


def test_altes_backup_bringt_den_startbestand_mit(b):
    daten = b.app.get("/api/backup"); daten.pop("hive_parts"); daten.pop("hive_setups")
    b.app.post("/api/restore", daten); assert len(b.alles()["teile"]) == 16 and len(b.alles()["setups"]) == 2


def test_backup_behaelt_eigene_werte_und_geloeschte_setups(b):
    b.wiegen(2.5); vid = b.volk(setupId=b.setup()["id"]); b.app.delete(f"/api/hive_setups/{b.setup('10er Dadant')['id']}")
    vorher = b.alles(); b.app.post("/api/restore", b.app.get("/api/backup"))
    assert b.alles() == vorher and b.leer(vid)["kg"] == 47.5
    b.app.server.init_db(); assert len(b.alles()["setups"]) == 1              # Neustart legt nichts nach


def test_vorgabe_fuer_neue_voelker(b):
    """Seit v3.0.02: eine Einstellung, die mit dem Setup verschwindet und im Backup bleibt."""
    assert b.alles()["vorgabe"] == ""                                         # nichts vorausgewaehlt
    sid = b.setup()["id"]; b.app.post("/api/settings", {"setupStandard": sid})
    assert b.alles()["vorgabe"] == sid
    b.app.post("/api/restore", b.app.get("/api/backup")); assert b.alles()["vorgabe"] == sid
    b.app.delete(f"/api/hive_setups/{b.setup('10er Dadant')['id']}"); assert b.alles()["vorgabe"] == sid
    b.app.delete(f"/api/hive_setups/{sid}"); assert b.alles()["vorgabe"] == ""
    assert "setupStandard" not in b.app.get("/api/settings")
