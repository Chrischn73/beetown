"""Fuetterung je Jahr, auch fuer archivierte und geloeschte Voelker (v2.9.86)."""
import json

from test_api import _volk
from test_v2965 import _js, braucht_node


def _futter(app, cid, datum, menge, typ="Sirup"):
    return app.post("/api/entries", {"colonyId": cid, "date": datum, "type": "Fütterung",
                                     "obs_extra": {"fuetterType": typ, "fuetterMenge": menge}})["id"]


def _gemerkt(app):
    return {(z["year"], z["fuetterType"]): z["liter"] for z in app.get("/api/feeding_deleted")}


def test_volk_loeschen_merkt_mengen_je_jahr_und_art(app):
    _, cid = _volk(app)
    _futter(app, cid, "2025-08-01", "2.5"); _futter(app, cid, "2025-09-01", "3")
    _futter(app, cid, "2026-08-01", "4"); _futter(app, cid, "2026-08-02", "1", "Zuckerwasser (1 : 1)")
    _futter(app, cid, "2026-08-03", "")
    app.post("/api/entries", {"colonyId": cid, "date": "2026-08-04", "type": "Durchsicht / Kontrolle"})
    app.post(f"/api/colonies/{cid}/archive")
    assert _gemerkt(app) == {}  # archiviert: Eintraege sind noch da
    app.delete(f"/api/colonies/{cid}")
    soll = {(2025, "Sirup"): 5.5, (2026, "Sirup"): 4, (2026, "Zuckerwasser (1 : 1)"): 1}
    assert _gemerkt(app) == soll
    app.delete(f"/api/colonies/{cid}")  # zweites Loeschen zaehlt nichts doppelt
    assert _gemerkt(app) == soll


def test_standort_loeschen_merkt_mengen(app):
    aid, cid = _volk(app)
    _futter(app, cid, "2026-08-01", "4")
    app.delete(f"/api/apiaries/{aid}")
    assert _gemerkt(app) == {(2026, "Sirup"): 4}


def test_alle_fuetterungen_entfernen_leert_auch_geloeschte(app):
    _, cid = _volk(app)
    _futter(app, cid, "2026-08-01", "4")
    app.delete(f"/api/colonies/{cid}")
    app.db().execute("INSERT INTO settings(key,value) VALUES('_lastBackupAt',?)", (app.server.now_iso(),)).connection.commit()
    app.post("/api/entries/clear-fuetterung")
    assert _gemerkt(app) == {}


def test_mengen_nicht_von_aussen_schreibbar(app):
    zeile = {"year": 2026, "fuetterType": "Sirup", "liter": 99}
    assert app.request("POST", "/api/feeding_deleted", zeile)[0] == 404
    assert app.request("PUT", "/api/feeding_deleted/abc", zeile)[0] == 404


@braucht_node
def test_futter_nach_jahr():
    def e(cid, name, datum, menge):
        return {"colonyId": cid, "colonyName": name, "apiaryName": "S", "date": datum,
                "obs_extra": {"fuetterType": "Sirup", "fuetterMenge": menge}}
    eintraege = [e("a", "1", "2026-08-01", "2.5"), e("a", "1", "2025-08-01", "7"),
                 e("b", "Archiv-2", "2026-08-01", "3"), e("a", "1", "", "50")]
    geloescht = [{"year": 2026, "fuetterType": "Sirup", "liter": 4}, {"year": 2024, "fuetterType": "Sirup", "liter": 1}]
    j = _js(["requeueEntryExtra", "futterNachJahr"],
            f"return futterNachJahr({json.dumps(eintraege)}, new Set(['a']), {json.dumps(geloescht)})")
    assert {y: d["gesamt"]["Sirup"] for y, d in j.items()} == {"2024": 1, "2025": 7, "2026": 9.5}
    b = j["2026"]["voelker"]["b"]
    assert b["archiviert"] and b["name"] == "2" and not j["2026"]["voelker"]["a"]["archiviert"]
