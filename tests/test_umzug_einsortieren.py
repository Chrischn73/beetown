"""Voelker einsortieren, Block-Erinnerung beim Umzug, Umweiselung ueber den Jahreswechsel."""
import json

import pytest

from test_v2965 import _js, braucht_node

KOPF = "🧪 Blockbehandlung fällig"


def _ort(app, name): return app.post("/api/apiaries", {"name": name})["id"]
def _volk(app, aid, name): return app.post("/api/colonies", {"apiaryId": aid, "name": name})["id"]
def _namen(app, aid): return [c["name"] for c in app.get(f"/api/colonies?apiaryId={aid}")]


def _sortiert(app, ort, *namen):
    """Standort mit Voelkern in genau dieser Reihenfolge (wie nach "Sortieren")"""
    aid = _ort(app, ort)
    ids = {n: _volk(app, aid, n) for n in namen}
    app.post("/api/colonies/reorder", {"order": list(ids.values())})
    return aid, ids


@pytest.mark.parametrize("reihe,neu,soll", [
    (["Volk 1", "Volk 2", "Volk 10"], "Volk 11", ["Volk 1", "Volk 2", "Volk 10", "Volk 11"]),
    (["Volk 1", "Volk 2", "Volk 10"], "volk 3", ["Volk 1", "Volk 2", "volk 3", "Volk 10"]),
    (["Volk 02", "Volk 03"], "Volk 1", ["Volk 1", "Volk 02", "Volk 03"]),
    (["Volk 01 (neu)", "Volk 03"], "Volk 02", ["Volk 01 (neu)", "Volk 02", "Volk 03"]),
    (["Volk 9", "Volk 1", "Volk 5"], "Volk 6", ["Volk 9", "Volk 1", "Volk 5", "Volk 6"]),  # von Hand sortiert
])
def test_neues_volk_an_seinem_platz(app, reihe, neu, soll):
    aid, _ = _sortiert(app, "A", *reihe)
    _volk(app, aid, neu)
    assert _namen(app, aid) == soll


def test_nie_sortiert_bleibt_nach_name(app):
    aid = _ort(app, "A")
    for n in ("c", "a", "b"): cid = _volk(app, aid, n)
    assert _namen(app, aid) == ["a", "b", "c"]
    app.put(f"/api/colonies/{cid}", {"name": "d"})
    assert _namen(app, aid) == ["a", "c", "d"]


@pytest.mark.parametrize("weg", ["put", "move"])
def test_umgezogenes_und_zurueckgeholtes_volk(app, weg):
    a, va = _sortiert(app, "A", "1", "2", "3", "4")
    b, _ = _sortiert(app, "B", "3a", "5", "6")
    if weg == "put": app.put(f"/api/colonies/{va['4']}", {"apiaryId": b})
    else: app.post(f"/api/colonies/{va['4']}/move", {"apiaryId": b})
    assert _namen(app, b) == ["3a", "4", "5", "6"] and _namen(app, a) == ["1", "2", "3"]
    app.post(f"/api/colonies/{va['2']}/archive")
    app.post(f"/api/colonies/{va['2']}/restore", {"apiaryId": b, "name": "5b"})
    assert _namen(app, b) == ["3a", "4", "5", "5b", "6"]


def test_move_unbekanntes_volk(app):
    assert app.request("POST", "/api/colonies/abcdef12/move", {"apiaryId": _ort(app, "A")})[0] == 404


def _erinnerung(app, aid, ort, tag, **voelker):
    zeilen = [f"• {n}: Stufe 2" + zusatz for n, (_, zusatz) in voelker.items()]
    return app.post("/api/reminders", {
        "text": "\n".join([KOPF] + zeilen), "apiaryId": aid, "apiaryName": ort, "dueDate": tag,
        "autoRefs": [{"colonyId": c, "name": n, "stage": 2} for n, (c, _) in voelker.items()]})["id"]


def _alle(app): return {r["id"]: r for r in app.get("/api/reminders")}


def test_block_erinnerung_zieht_mit(app):
    a, va = _sortiert(app, "A", "v1", "v2")
    b, vb = _sortiert(app, "B", "v3")
    rid = _erinnerung(app, a, "A", "2027-01-04", v1=(va["v1"], " (erst abends)"), v2=(va["v2"], ""))
    fremd = app.post("/api/reminders", {"text": "Futter", "apiaryId": a, "apiaryName": "A"})["id"]

    app.put(f"/api/colonies/{va['v1']}", {"apiaryId": b})     # geteilt: neue Erinnerung in B
    alle = _alle(app); neu = next(r for i, r in alle.items() if i not in (rid, fremd))
    assert alle[rid]["text"] == KOPF + "\n• v2: Stufe 2" and [x["name"] for x in alle[rid]["autoRefs"]] == ["v2"]
    assert neu["text"] == KOPF + "\n• v1: Stufe 2 (erst abends)" and neu["dueDate"] == "2027-01-04"
    assert (neu["apiaryId"], neu["apiaryName"]) == (b, "B") and [x["colonyId"] for x in neu["autoRefs"]] == [va["v1"]]

    app.put(f"/api/colonies/{va['v2']}", {"apiaryId": b})     # letztes Volk: in B zusammengelegt, A leer
    alle = _alle(app)
    assert set(alle) == {neu["id"], fremd} and alle[fremd]["apiaryId"] == a
    assert alle[neu["id"]]["text"] == KOPF + "\n• v1: Stufe 2 (erst abends)\n• v2: Stufe 2"
    assert len(alle[neu["id"]]["autoRefs"]) == 2


def test_block_erinnerung_einzeln_und_anderer_tag(app):
    a, va = _sortiert(app, "A", "v1")
    b, vb = _sortiert(app, "B", "v3")
    rid = _erinnerung(app, a, "A", "2027-01-04", v1=(va["v1"], ""))
    andere = _erinnerung(app, b, "B", "2027-01-05", v3=(vb["v3"], ""))
    vorher = _alle(app)[andere]
    app.put(f"/api/colonies/{va['v1']}", {"apiaryId": b})
    alle = _alle(app)
    assert set(alle) == {rid, andere} and alle[andere] == vorher
    assert (alle[rid]["apiaryId"], alle[rid]["apiaryName"]) == (b, "B")
    app.put(f"/api/colonies/{va['v1']}", {"apiaryId": b, "notes": "x"})   # gleicher Standort: nichts passiert
    assert _alle(app) == alle


@braucht_node
def test_umweiselung_erledigt_schliesst_alle_offenen_jahre():
    def lauf(liste, auto, rest):
        return _js(["requeueItemVisible", "requeueErledigt", "requeueWiederOffen"],
                   f"const l={json.dumps(liste)}, a={json.dumps(auto)}; {rest}; return l")
    manuell = {"manual": {"reason": "x"}}
    liste = {"2025": {"v": {"done": True, "doneAt": "2025-07-01"}},
             "2026": {"w": dict(manuell)}, "2027": {"v": dict(manuell)}}
    auto = {"2025": {"v": {"swarm": ["2025-05-01"]}}, "2026": {"v": {"swarm": ["2026-05-01"]}}}
    zu = lauf(liste, auto, "requeueErledigt(l,a,'v','2027-01-03')")
    assert zu["2026"]["v"] == {"done": True, "doneAt": "2027-01-03"}        # nur automatisch erkannt
    assert zu["2027"]["v"]["done"] and zu["2025"]["v"]["doneAt"] == "2025-07-01"
    assert zu["2026"]["w"] == manuell                                       # anderes Volk
    auf = lauf(zu, auto, "requeueWiederOffen(l,'2027','v')")
    assert not auf["2026"]["v"]["done"] and not auf["2027"]["v"]["done"] and auf["2025"]["v"]["done"]
    # aus der Liste Entferntes bleibt entfernt, nicht vorhandene Jahre entstehen nicht
    weg = {"2026": {"v": {"removedCriteria": ["swarm"], "manual": None}}}
    assert lauf(weg, {"2026": auto["2026"]}, "requeueErledigt(l,a,'v','2027-01-03')") == weg
