"""Fehlerbehebungen aus v2.9.63 (Server-Seite)."""
import gzip
import json
import urllib.error
import urllib.request


def _volk(app, name="1", **felder):
    aid = app.post("/api/apiaries", {"name": "Stand A"})["id"]
    return aid, app.post("/api/colonies", {"apiaryId": aid, "name": name, **felder})["id"]


# ---------- Speichern ----------

def test_put_auf_geloeschten_datensatz_meldet_404(app):
    _, cid = _volk(app)
    eid = app.post("/api/entries", {"colonyId": cid, "date": "2026-12-01"})["id"]
    app.delete(f"/api/entries/{eid}")
    status, daten, _ = app.request("PUT", f"/api/entries/{eid}", {"notes": "x"})
    assert status == 404 and "existiert nicht mehr" in json.loads(daten)["error"]


def test_erneutes_anlegen_mit_gleicher_id_aendert_statt_zu_verdoppeln(app):
    _, cid = _volk(app)
    body = {"neueId": "a1b2c3d4e5f60718", "colonyId": cid, "date": "2026-12-01", "notes": "erst"}
    assert app.post("/api/entries", body)["id"] == "a1b2c3d4e5f60718"
    vorher = app.get(f"/api/entries?colonyId={cid}")[0]
    assert app.post("/api/entries", {**body, "notes": "korrigiert"})["id"] == "a1b2c3d4e5f60718"
    eintraege = app.get(f"/api/entries?colonyId={cid}")
    assert len(eintraege) == 1 and eintraege[0]["notes"] == "korrigiert"
    assert eintraege[0]["createdAt"] == vorher["createdAt"]


def test_doppeltes_anlegen_gilt_auch_fuer_verkauf_und_sirup(app):
    for pfad, liste in (("/api/honey_sales", "/api/honey_sales"), ("/api/sirup_calc", "/api/sirup_calc")):
        for _ in range(2):
            app.post(pfad, {"neueId": "ffff0000ffff0000", "date": "2026-12-01"})
        assert len(app.get(liste)) == 1, pfad


def test_ungueltige_neue_id_400(app):
    for wert in ("../x", 5, ""):
        status, _, _ = app.request("POST", "/api/apiaries", {"name": "A", "neueId": wert})
        assert status == 400, wert


def test_anlegezeit_wird_ergaenzt(app):
    _, cid = _volk(app)
    app.post("/api/entries", {"colonyId": cid, "varroaCount": "3"})
    assert app.get(f"/api/entries?colonyId={cid}")[0]["createdAt"].startswith("20")


# ---------- Archiv ----------

def test_archiv_vorsilbe_faellt_beim_zurueckholen_weg(app):
    _, cid = _volk(app, "V1")
    app.post(f"/api/colonies/{cid}/archive")
    assert app.get(f"/api/colonies/{cid}")["name"] == "Archiv-V1"
    app.post(f"/api/colonies/{cid}/restore", {})
    assert app.get(f"/api/colonies/{cid}")["name"] == "V1"


def _block_erinnerung(app, *voelker):
    zeilen = "\n".join(f"• {n}: Stufe 2" for _, n in voelker)
    return app.post("/api/reminders", {
        "text": "🧪 Blockbehandlung fällig\n" + zeilen,
        "autoRefs": [{"colonyId": c, "name": n, "stage": 2} for c, n in voelker]})["id"]


def test_block_erinnerung_verliert_nur_das_archivierte_volk(app):
    _, a = _volk(app, "V1")
    _, b = _volk(app, "V2")
    _block_erinnerung(app, (a, "V1"), (b, "V2"))
    app.post(f"/api/colonies/{a}/archive")
    r = app.get("/api/reminders")[0]
    assert r["text"] == "🧪 Blockbehandlung fällig\n• V2: Stufe 2"
    assert [x["colonyId"] for x in r["autoRefs"]] == [b]


def test_block_erinnerung_faellt_mit_letztem_volk_weg_eigene_bleibt(app):
    _, a = _volk(app, "V1")
    _block_erinnerung(app, (a, "V1"))
    app.post("/api/reminders", {"text": "Futter kaufen"})
    app.delete(f"/api/colonies/{a}")
    assert [r["text"] for r in app.get("/api/reminders")] == ["Futter kaufen"]


# ---------- Standard-Produkte ----------

def test_neustart_laesst_eigene_produktaenderungen_stehen(app):
    p = app.get("/api/honey_products")[0]
    app.put(f"/api/honey_products/{p['id']}", {**p, "color": "", "kind": "sonstige", "sortOrder": 42})
    app.server.init_db()
    neu = next(x for x in app.get("/api/honey_products") if x["id"] == p["id"])
    assert (neu["color"], neu["kind"], neu["sortOrder"]) == ("", "sonstige", 42)


def test_neustart_legt_geloeschte_standards_nicht_neu_an(app):
    for t in ("honey_products", "trachten"):
        for x in app.get(f"/api/{t}"):
            app.delete(f"/api/{t}/{x['id']}")
    app.server.init_db()
    assert app.get("/api/honey_products") == [] and app.get("/api/trachten") == []


def test_altes_backup_ohne_produktspalten_bekommt_standards(app):
    app.post("/api/restore", {"app": "imkerei", "honey_products": [
        {"id": "p1", "name": "Sommertracht 500g", "price": 7}, {"id": "p2", "name": "Met", "price": 9}]})
    p = {x["id"]: x for x in app.get("/api/honey_products")}
    assert p["p1"]["color"] == "#e8590c" and p["p2"]["color"] == "" and p["p2"]["kind"] == "sonstige"


# ---------- Sammelabrufe ----------

def test_alle_voelker_in_einem_abruf(app):
    a, c1 = _volk(app, "V1")
    _, c2 = _volk(app, "V2")
    app.post(f"/api/colonies/{c2}/archive")
    alle = app.get("/api/colonies?alle=1")
    assert [(c["id"], c["apiaryName"]) for c in alle] == [(c1, "Stand A")]
    einzeln = app.get(f"/api/colonies?apiaryId={a}")[0]
    assert {k: v for k, v in alle[0].items() if k != "apiaryName"} == einzeln


def test_eintrags_uebersicht_entspricht_einzelabruf(app):
    _, c1 = _volk(app, "V1")
    _, c2 = _volk(app, "V2")
    for tag, obs in (("05", ["queen_seen"]), ("20", ["swarm_open"]), ("11", [])):
        app.post("/api/entries", {"colonyId": c1, "date": f"2026-12-{tag}", "obs": obs})
    erg = app.get("/api/entries/uebersicht")
    einzeln = app.get(f"/api/entries?colonyId={c1}")
    assert erg[c1] == {"anzahl": 3, "datum": einzeln[0]["date"], "obs": einzeln[0]["obs"], "swarmMood": ""} and c2 not in erg
    assert erg[c1]["obs"] == ["swarm_open"]


# ---------- Uebertragung ----------

def _hole(app, pfad, **kopf):
    req = urllib.request.Request(app.url + pfad, headers={k.replace("_", "-"): v for k, v in kopf.items()})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, r.read(), r.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers


def test_gzip_nur_auf_wunsch_und_inhaltsgleich(app):
    _, roh, h = _hole(app, "/app.js")
    assert "Content-Encoding" not in h
    _, gepackt, h2 = _hole(app, "/app.js", Accept_Encoding="gzip")
    assert h2["Content-Encoding"] == "gzip" and gzip.decompress(gepackt) == roh and len(gepackt) < len(roh) / 3
    app.post("/api/apiaries", {"name": "ä" * 3000})
    _, j1, _ = _hole(app, "/api/apiaries")
    _, j2, h3 = _hole(app, "/api/apiaries", Accept_Encoding="gzip")
    assert h3["Content-Encoding"] == "gzip" and gzip.decompress(j2) == j1


def test_unveraenderte_datei_gibt_304(app):
    _, _, h = _hole(app, "/app.js")
    status, daten, _ = _hole(app, "/app.js", If_None_Match=h["ETag"])
    assert status == 304 and daten == b""
    assert _hole(app, "/app.js", If_None_Match='W/"alt"')[0] == 200


# ---------- Backup-Zeitpunkt ----------

def test_gescheiterter_export_gilt_nicht_als_backup(app, monkeypatch):
    def kaputt(*a, **kw):
        raise OSError("Platte voll")
    monkeypatch.setattr(app.server.zipfile, "ZipFile", kaputt)
    assert app.request("GET", "/api/backup?format=zip")[0] == 500
    assert "_lastBackupAt" not in app.get("/api/settings")
