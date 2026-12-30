"""Fehler aus der Gesamtpruefung vom 30.12.2026 (v2.9.83)."""
import datetime
import importlib.util
import io
import json
import os
import re
import socket
import sqlite3
import tarfile
import time
import zipfile

import pytest

from test_api import _foto, _volk
from test_setup_skripte import SETUP, _archive, backup  # noqa: F401 (Fixture)
from test_v2965 import _js, braucht_node

TAG = 24 * 3600


# ---------- Server ----------

def test_fuetterung_entfernen_laesst_durchsichten_stehen(app):
    _, cid = _volk(app)
    pid, pfad = _foto(app)
    futter = {"fuetterType": "Sirup", "fuetterMenge": "2"}
    def neu(**f): return app.post("/api/entries", {"colonyId": cid, "date": "2026-08-01", **f})["id"]
    durchsicht = neu(type="Durchsicht / Kontrolle", notes="WICHTIG", photos=[{"id": pid, "caption": ""}],
                     obs_extra={**futter, "gewicht": "31"})
    leer = neu(type="Fütterung", temper="---", strength="---", food="---", obs_extra=dict(futter, swarm_open_count=0))
    mit_notiz = neu(type="Fütterung", notes="Eimer undicht", obs_extra=futter)
    app.db().execute("INSERT INTO settings(key,value) VALUES('_lastBackupAt',?)", (app.server.now_iso(),)).connection.commit()

    erg = app.post("/api/entries/clear-fuetterung")

    assert erg["deleted"] == 1 and erg["geleert"] == 2
    rest = {e["id"]: e for e in app.get(f"/api/entries?colonyId={cid}")}
    assert set(rest) == {durchsicht, mit_notiz} and leer not in rest
    assert rest[durchsicht]["notes"] == "WICHTIG" and rest[durchsicht]["obs_extra"] == {"gewicht": "31"}
    assert os.path.exists(pfad)


def _block_erinnerung(app, *zeilen, refs):
    return app.post("/api/reminders", {"text": "🧪 Blockbehandlung fällig\n" + "\n".join(zeilen), "autoRefs": refs})["id"]


def test_block_zuruecksetzen_raeumt_erinnerungen_auf(app):
    _, cid = _volk(app, oxalBlockStage="1", oxalBlockStartAt="2026-12-20")
    _block_erinnerung(app, "• 1: Stufe 2 (erst abends)", refs=[{"colonyId": cid, "name": "1", "stage": 2}])
    eigene = app.post("/api/reminders", {"text": "Futter kaufen"})["id"]
    app.db().execute("INSERT INTO settings(key,value) VALUES('_lastBackupAt',?)", (app.server.now_iso(),)).connection.commit()
    app.post("/api/colonies/clear-oxalblock")
    assert [r["id"] for r in app.get("/api/reminders")] == [eigene]


def test_verwaiste_fotos_kommen_nach_restore_zurueck(app):
    _, cid = _volk(app)
    pid, pfad = _foto(app, 2 * TAG)
    app.post("/api/entries", {"colonyId": cid, "photos": [{"id": pid, "caption": ""}]})
    sicherung = app.get("/api/backup")
    con = app.db(); con.execute("DELETE FROM entries"); con.commit(); con.close()

    app.server.fotos_aufraeumen()
    ablage = os.path.join(app.server.FOTO_VERWAIST_DIR, pid + ".jpg")
    assert not os.path.exists(pfad) and os.path.exists(ablage)
    app.server.fotos_aufraeumen()
    assert os.path.exists(ablage)                        # die 30 Tage zaehlen ab dem Verschieben

    app.post("/api/restore", sicherung)
    assert os.path.exists(pfad) and not os.path.exists(ablage)


def test_verwaiste_fotos_verschwinden_nach_30_tagen(app):
    pid, _ = _foto(app, 2 * TAG)
    app.server.fotos_aufraeumen()
    ablage = os.path.join(app.server.FOTO_VERWAIST_DIR, pid + ".jpg")
    os.utime(ablage, (time.time() - 31 * TAG,) * 2)
    app.server.fotos_aufraeumen()
    assert not os.path.exists(ablage)


def test_zip_restore_mit_defektem_foto(app):
    _volk(app)
    puffer = io.BytesIO()
    with zipfile.ZipFile(puffer, "w") as zf:
        zf.writestr("backup.json", json.dumps(app.get("/api/backup")))
        zf.writestr("photos/gut.jpg", b"GUT" * 50)
        zf.writestr("photos/kaputt.jpg", b"KAPUTTESFOTO" * 50)
    daten = puffer.getvalue().replace(b"KAPUTTESFOTO", b"kAPUTTESFOTO", 1)
    erg = app.json("POST", "/api/restore", raw=daten, content_type="application/zip")
    assert erg == {"ok": True, "fotosDefekt": 1}
    assert os.listdir(app.server.PHOTO_DIR) == ["gut.jpg"] and len(app.get("/api/apiaries")) == 1


@pytest.mark.parametrize("ziel", ["logo", "photos"])
def test_abgebrochener_upload_aendert_nichts(app, ziel):
    app.json("POST", "/api/logo", raw=b"altes Logo", content_type="image/jpeg")
    with socket.create_connection(("127.0.0.1", app.httpd.server_port), timeout=10) as s:
        s.sendall(f"POST /api/{ziel} HTTP/1.1\r\nHost: x\r\nContent-Length: 9000\r\n\r\nhalb".encode())
        s.shutdown(socket.SHUT_WR)
        assert b" 400 " in s.makefile("rb").readline()
    assert app.request("GET", "/api/logo")[1] == b"altes Logo"
    assert os.listdir(app.server.PHOTO_DIR) == []


def test_unveraendert_geprueft_zaehlt_als_aktuelles_backup(app, tmp_path, monkeypatch):
    monkeypatch.setattr(app.server, "BACKUP_DIR", str(tmp_path)); monkeypatch.setattr(app.server, "PI_MARKER_DIR", str(tmp_path))
    archiv, merker = tmp_path / "imkerei-backup-2026-12-01-033000.tar.gz", tmp_path / app.server.BACKUP_GEPRUEFT
    con = app.db()
    merker.touch()
    assert not app.server.has_recent_backup(con)         # ohne Archiv gilt der Merker nicht
    archiv.touch(); os.utime(archiv, (time.time() - 10 * TAG,) * 2)
    assert app.server.has_recent_backup(con)
    os.utime(merker, (time.time() - 5 * TAG,) * 2)
    assert not app.server.has_recent_backup(con)
    con.close()


def test_uebersicht_liefert_schwarmstimmung(app):
    _, cid = _volk(app)
    app.post("/api/entries", {"colonyId": cid, "date": "2026-05-01", "obs_extra": {"swarmMood": "stark"}})
    assert app.get("/api/entries/uebersicht")[cid]["swarmMood"] == "stark"


# ---------- Backup-Skripte ----------

def test_backup_enthaelt_datenbank_schnappschuss(backup):  # noqa: F811
    db = backup.ziel.parent / "imkerei" / "data" / "app.db"
    con = sqlite3.connect(db); con.execute("PRAGMA journal_mode=WAL")
    con.execute("CREATE TABLE t(x)"); con.execute("INSERT INTO t VALUES(42)"); con.commit()   # steht nur im WAL
    erg = backup()
    assert erg.returncode == 0 and "WARNUNG" not in erg.stderr, erg.stderr
    con.close()
    assert len(_archive(backup.ziel)) == 1
    with tarfile.open(backup.ziel / _archive(backup.ziel)[0]) as tar:
        namen = [n for n in tar.getnames() if "app.db" in n or "schnappschuss" in n]
        assert namen == ["imkerei/data/app.db"]
        tar.extract("imkerei/data/app.db", backup.ziel.parent / "aus", filter="data")
    kopie = sqlite3.connect(backup.ziel.parent / "aus" / "imkerei" / "data" / "app.db")
    assert kopie.execute("SELECT x FROM t").fetchall() == [(42,)]
    assert kopie.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    kopie.close()


def test_backup_mit_unlesbarer_datenbank_sichert_trotzdem(backup):  # noqa: F811
    (backup.ziel.parent / "imkerei" / "data" / "app.db").write_bytes(b"keine Datenbank" * 100)
    erg = backup()
    assert erg.returncode == 0 and "WARNUNG" in erg.stderr
    assert not [n for n in os.listdir(backup.ziel) if "schnappschuss" in n]
    with tarfile.open(backup.ziel / _archive(backup.ziel)[0]) as tar:
        assert "imkerei/data/app.db" in tar.getnames()


def test_portal_update_bringt_alle_eingerichteten_skripte_mit():
    """Was install.sh nach /opt/backup-scripts kopiert, muss auch ein normales Portal-Update ersetzen."""
    text = open(os.path.join(SETUP, "install.sh"), encoding="utf-8").read()
    portal = json.loads(re.search(r"apps\.d/imkerei\.json << JSONEOF\n(.*?)\nJSONEOF", text, re.S).group(1))
    quellen = {e["src"] for e in portal["update"]["file_map"]}
    kopiert = set(re.findall(r'cp "\$SCRIPT_DIR/([^"]+)" /opt/backup-scripts/', text))
    assert len(kopiert) == 3 and {"setup/" + k for k in kopiert} <= quellen
    assert all(os.path.exists(os.path.join(os.path.dirname(SETUP), q)) for q in quellen)


def _modul(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), os.path.join(SETUP, name + ".py"))
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    return m


@pytest.mark.parametrize("hoechstens", [20, 21, 30])
def test_rotation_ohne_luecken_in_den_letzten_wochen(tmp_path, monkeypatch, hoechstens):
    rotate = _modul("imkerei-backup-rotate")
    vorhanden, start = set(), datetime.datetime(2026, 1, 1, 3, 30)
    monkeypatch.setattr(rotate.os, "listdir", lambda _: list(vorhanden))
    for tag in range(300):
        for stunde in ([0] if tag % 4 else [0, 9]):      # jeden vierten Tag ein zweites Backup
            zeit = start + datetime.timedelta(days=tag, hours=stunde)
            vorhanden.add(zeit.strftime("imkerei-backup-%Y-%m-%d-%H%M%S.tar.gz"))
            vorhanden -= set(rotate.backups_to_delete("x", hoechstens))
    alter = sorted({(zeit.date() - rotate.parse_dt(n).date()).days for n in vorhanden})
    assert len(vorhanden) <= hoechstens
    assert alter[:14] == list(range(14))
    assert max(b - a for a, b in zip(alter, alter[1:]) if a < 30) <= 8, alter


def test_rotation_viele_backups_an_einem_tag(tmp_path):
    rotate = _modul("imkerei-backup-rotate")
    for tag in range(1, 21): (tmp_path / f"imkerei-backup-2026-12-{tag:02d}-033000.tar.gz").touch()
    for h in range(8, 23): (tmp_path / f"imkerei-backup-2026-12-20-{h:02d}0000.tar.gz").touch()
    weg = set(rotate.backups_to_delete(str(tmp_path), 30))
    tage = {n[15:25] for n in os.listdir(tmp_path) if n not in weg}
    assert {f"2026-12-{t:02d}" for t in range(8, 21)} <= tage


@pytest.mark.parametrize("zustand,laeuft", [("activating", True), ("active", True), ("inactive", False), ("failed", False)])
def test_neustart_erkennt_laufendes_backup(monkeypatch, zustand, laeuft):
    m = _modul("imkerei-systemneustart")
    monkeypatch.setattr(m, "portal_vorgang_laeuft", lambda: False)
    monkeypatch.setattr(m.subprocess, "run", lambda *a, **k: type("E", (), {"stdout": zustand + "\n", "returncode": 3})())
    assert bool(m.beschaeftigt()) is laeuft


# ---------- app.js ----------

BLOCK = ["blockZeile", "blockZeilenNr", "blockErinnerungOhne", "blockErinnerungMit"]
KOPF = "🧪 Blockbehandlung fällig"


@braucht_node
def test_block_erinnerung_behaelt_eigene_zeilen():
    r = {"text": f"{KOPF}\n• Volk 1: Stufe 2\n• Volk 2: Stufe 2 (erst abends)\n• Volk 10: Stufe 2\nMaske mitnehmen",
         "autoRefs": [{"colonyId": c, "name": n, "stage": 2} for c, n in (("a", "Volk 1"), ("b", "Volk 2"), ("c", "Volk 10"))]}
    ohne1, ohne12, alle, fremd, mit = _js(BLOCK, f"""const r={json.dumps(r)};
        const a=blockErinnerungOhne(r,{{id:'a',name:'Volk 1'}}), b=blockErinnerungOhne(a,{{id:'b',name:'Volk 2'}});
        return [a, b, blockErinnerungOhne(b,{{id:'c',name:'Volk 10'}}), blockErinnerungOhne(r,{{id:'x',name:'Volk 9'}}),
                blockErinnerungMit(a,{{id:'a',name:'Volk 1'}},3)];""")
    assert ohne1["text"] == f"{KOPF}\n• Volk 2: Stufe 2 (erst abends)\n• Volk 10: Stufe 2\nMaske mitnehmen" and not ohne1["leer"]
    assert ohne12["text"] == f"{KOPF}\n• Volk 10: Stufe 2\nMaske mitnehmen"
    assert alle["leer"] and alle["autoRefs"] == [] and fremd is None
    assert mit["text"].split("\n")[-2:] == ["• Volk 1: Stufe 3", "Maske mitnehmen"]


@braucht_node
def test_block_erinnerung_ohne_zuordnung_nur_am_selben_standort():
    r = json.dumps({"text": f"{KOPF}\n• 1: Stufe 2\n• 2: Stufe 2", "apiaryId": "s", "autoRefs": []})
    hier, dort = _js(BLOCK, f"return [blockErinnerungOhne({r},{{id:'a',name:'1',apiaryId:'s'}}), blockErinnerungOhne({r},{{id:'a',name:'1',apiaryId:'t'}})]")
    assert hier["text"] == f"{KOPF}\n• 2: Stufe 2" and dort is None


STUFEN = ["addDays", "OXAL_BLOCK_DAYS", "blockNeueStufe", "demareeNeueStufe"]


@braucht_node
def test_nachgetragene_stufe_ueberschreibt_kein_neueres_datum():
    block = {"oxalBlockStage": "1", "oxalBlockStartAt": "2026-12-28", "oxalBlockLastAt": "2026-12-28"}
    f = lambda s, d, c=block: _js(STUFEN, f"return blockNeueStufe({json.dumps(c)},{s},'{d}')")  # noqa: E731
    assert f(2, "2026-12-24") == {"oxalBlockStage": "2", "oxalBlockStartAt": "2026-12-24", "oxalBlockLastAt": "2026-12-28"}
    assert f(2, "2027-01-01") == {"oxalBlockStage": "2", "oxalBlockStartAt": "2026-12-28", "oxalBlockLastAt": "2027-01-01"}
    assert f(2, "2026-11-01") == {} and f(1, "2026-11-20") == {}
    assert f(1, "2026-12-30", {}) == {"oxalBlockStage": "1", "oxalBlockStartAt": "2026-12-30", "oxalBlockLastAt": "2026-12-30"}
    assert f(2, "2026-12-30", {"oxalBlockStage": "1"})["oxalBlockStartAt"] == "2026-12-30"


NACH = ["addDays", "stufenStand", "stufenNachziehen"]


@braucht_node
def test_nachgetragene_stufe_laesst_sich_korrigieren_und_loeschen():
    def f(stand, andere, eintrag, datum, tage=22, ab_start="true"):
        felder = ("id", "date", "s")
        e = [dict(zip(felder, x)) for x in [*andere, eintrag]]
        return _js(NACH, f"const e={json.dumps(e)}; return stufenNachziehen({json.dumps(stand)}, e.slice(0,-1), e.at(-1), '{datum}', 's', {tage}, {ab_start})")
    s1, nachtrag = ("a", "2026-12-26", "1"), ("b", "2026-12-22", "2")
    stand = {"stufe": "2", "start": "2026-12-22", "letzte": "2026-12-26"}
    assert f(stand, [s1], nachtrag, "") == {"stufe": "1", "start": "2026-12-26", "letzte": "2026-12-26"}
    assert f(stand, [s1], nachtrag, "2026-12-30") == {"stufe": "2", "start": "2026-12-26", "letzte": "2026-12-30"}
    # falsches Jahr: am Volk nie angekommen, nach der Korrektur schon
    stand1 = {"stufe": "1", "start": "2026-12-26", "letzte": "2026-12-26"}
    assert f(stand1, [s1], ("b", "2025-12-30", "2"), "2026-12-30") == {"stufe": "2", "start": "2026-12-26", "letzte": "2026-12-30"}
    assert f(stand1, [s1], ("b", "2025-12-30", "2"), "") == stand1
    # neuer Block faelschlich vor den abgeschlossenen datiert
    assert f(stand1, [s1], ("b", "2025-01-20", "1"), "2027-01-20") == {"stufe": "1", "start": "2027-01-20", "letzte": "2027-01-20"}
    # Beginn von Hand am Volk gesetzt: bleibt
    assert f({**stand, "start": "2026-12-20"}, [s1], nachtrag, "2026-12-30")["start"] == "2026-12-20"
    # nichts uebrig, Vorjahr oder von Hand gesetzte Stufe: hier nicht zustaendig
    assert f(stand1, [], s1, "") is None and f(stand1, [("x", "2025-12-01", "3")], s1, "") is None
    assert f({**stand, "stufe": "4"}, [s1], nachtrag, "") is None
    # Demaree: Frist zaehlt ab der letzten Stufe
    d = [("a", "2026-05-01", "1"), ("b", "2026-06-20", "2")]
    assert f({"stufe": "3", "letzte": "2026-07-20"}, d, ("c", "2026-07-20", "3"), "", 61, "false")["stufe"] == "2"


@braucht_node
def test_vermerk_nach_teilweise_zurueckgesetztem_rabatt():
    assert _js(["anpassungsVermerk"], "globalThis.fmtEUR=x=>x.toFixed(2); return [anpassungsVermerk(20,15), anpassungsVermerk(10,12), anpassungsVermerk(5,5)]") \
        == ["Rabatt: 5.00 (20.00 → 15.00)", "Aufpreis: 2.00 (10.00 → 12.00)", ""]


@braucht_node
def test_demaree_stufe_nachtragen():
    f = lambda c, l, s, d: _js(STUFEN, f"return demareeNeueStufe({json.dumps(c)},{l},{s},'{d}')")  # noqa: E731,E741
    laeuft = {"demareeStage": "1", "demareedAt": "2026-05-20"}
    assert f(laeuft, "true", 2, "2026-05-10") == {"demareeStage": "2", "demareedAt": "2026-05-20", "demareeEndedAt": ""}
    assert f(laeuft, "true", 2, "2026-05-29")["demareedAt"] == "2026-05-29"
    beendet = {"demareeStage": "3", "demareedAt": "2026-05-20", "demareeEndedAt": "2026-06-10"}
    assert f(beendet, "false", 1, "2026-06-01") == {}
    assert f(beendet, "false", 1, "2027-05-01") == {"demareeStage": "1", "demareedAt": "2027-05-01", "demareeEndedAt": ""}


HEUTE = "globalThis.todayInput=()=>'2026-06-15'; globalThis.window={_demareeShowDays:%d};"


@braucht_node
def test_tage_seit_und_vergessenes_demaree():
    assert _js(["tageSeit"], HEUTE % 40 + "return ['2026-06-15','2026-06-14','2026-03-28'].map(tageSeit)") == [0, 1, 79]
    code = "return ['2026-06-01','2026-04-20','2026-04-01'].map(d=>demareeLaeuftNoch({demareeStage:'3',demareedAt:d}))"
    assert _js(["tageSeit", "demareeLaeuftNoch"], HEUTE % 10 + code) == [True, True, False]


@braucht_node
def test_honigraum_folgt_dem_eintrag():
    hrs = [{"nr": "02", "date": "2026-05-09"}, {"nr": "30", "date": "2026-05-01"}, {"nr": "01", "date": "2026-04-01"}]
    f = lambda alt, neu, h=hrs: _js(["hrNachEintrag"], f"globalThis.HR_MAX=8; return hrNachEintrag({json.dumps(h)},{json.dumps(alt)},{json.dumps(neu)})")  # noqa: E731
    alt, neu = {"nr": "30", "date": "2026-05-01"}, {"nr": "03", "date": "2026-05-01"}
    assert [h["nr"] for h in f(alt, neu)["hrs"]] == ["02", "03", "01"]
    assert [h["nr"] for h in f(alt, None)["hrs"]] == ["02", "01"]
    assert [h["nr"] for h in f(None, neu)["hrs"]] == ["03", "02", "30", "01"]          # neue oben
    assert f(alt, alt)["geaendert"] is False
    assert f({"nr": "77", "date": "x"}, None)["geaendert"] is False                    # laengst geerntet
    assert f(alt, dict(alt, date="2026-05-02"))["hrs"][1]["date"] == "2026-05-02"
    voll = f(None, neu, [{"nr": str(i), "date": "x"} for i in range(8)])
    assert voll["voll"] and not voll["geaendert"]
    assert len(f(None, neu, [{"nr": str(i), "date": "x"} for i in range(7)])["hrs"]) == 8


@braucht_node
def test_suche_feld_und_wert():
    blobs = [["Art: Durchsicht", "Futter: 3 – Mittel", "Volksstärke: 5 – stark"], ["Volksstärke: 3 – mittel", "Futter: 4 – Gut"],
             ["Notizen: Achtung: Drohnen · Wespen am Flugloch", "Volk: 3"]]
    f = lambda q: _js(["sucheTrifft"], f"return {json.dumps(blobs)}.map(b=>sucheTrifft(b,{json.dumps(q)}))")  # noqa: E731
    assert f("Futter: Mittel") == [True, False, False]
    assert f("Futter:mittel") == [True, False, False]
    assert f("durchsicht Futter: Mittel Volksstärke: stark") == [True, False, False]
    assert f("Futter: Mittel durchsicht") == [True, False, False]            # freies Wort dahinter
    assert f("mittel") == [True, True, False] and f("achtung: wespen") == [False, False, True]
    assert f("Notizen: wespen") == [False, False, True] and f("Volk: 3 Drohnen") == [False, False, True]
    assert f("Futter:") == [True, True, False]


@braucht_node
def test_zaehlung_mit_weiteren_angaben():
    f = lambda e: _js(["requeueEntryExtra", "eintragHatWeiteres"], f"return eintragHatWeiteres({json.dumps(e)})")  # noqa: E731
    leer = {"varroaCount": "5", "notes": "x", "obs": [], "temper": "---", "obs_extra": {"swarm_open_count": 0, "wabenPositions": []}}
    assert f(leer) is False
    assert f({**leer, "obs_extra": {"fuetterType": "Sirup"}}) and f({**leer, "temper": "2 – ruhig"}) and f({**leer, "obs": ["eggs"]})


@braucht_node
def test_nur_echte_farben():
    assert _js(["nurFarbe"], """return ['#FFd43b','"><img src=x>','',null,'#fff'].map(nurFarbe)""") == ["#FFd43b", "", "", "", ""]


def test_volksnamen_ueberall_numerisch_sortiert():
    with open(os.path.join(os.path.dirname(SETUP), "static", "app.js"), encoding="utf-8") as f:
        code = f.read()
    assert not re.search(r"\b(a|b)\.(name|colonyName)\.localeCompare\([^)]*'de'\)", code)


@braucht_node
def test_suche_dezimalpunkt_und_komma():
    blobs = [["Fütterung: Sirup 2,5 L"], ["Fütterung: Sirup 25 L"], ["Datum: 12.05.2026"]]
    f = lambda q: _js(["sucheTrifft"], f"return {json.dumps(blobs)}.map(b=>sucheTrifft(b,{json.dumps(q)}))")  # noqa: E731
    assert f("2,5") == f("2.5") == f("Fütterung: 2.5") == [True, False, False]
    assert f("12.05") == [False, False, True]


@braucht_node
def test_zahlenfelder_in_grenzen():
    f = lambda *a: _js(["zahlInGrenzen"], f"return zahlInGrenzen(...{json.dumps(a)})")  # noqa: E731
    assert [f(w, "1", "30", "") for w in ("0", "-3", "11", "99", "2.4", "x")] == ["1", "1", "11", "30", "2", ""]
    assert [f(w, "0", "", "0.1") for w in ("-1", "44.5", "900")] == ["0", "44.5", "900"]


def test_restore_lehnt_andere_json_formen_ab(app):
    for body in ([1, 2], "text", 5):
        assert app.request("POST", "/api/restore", body)[0] == 400, body
