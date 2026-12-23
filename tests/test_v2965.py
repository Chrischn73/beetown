"""Fehlerbehebungen aus v2.9.65: Server-Seite und reine Rechenfunktionen aus app.js."""
import json
import os
import re
import shutil
import socket
import subprocess
from datetime import datetime

import pytest

PROJEKT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _volk(app):
    aid = app.post("/api/apiaries", {"name": "Stand A"})["id"]
    return app.post("/api/colonies", {"apiaryId": aid, "name": "1"})["id"]


# ---------- Server ----------

def test_eintrag_ohne_datum_bekommt_heute_und_behaelt_es(app):
    cid = _volk(app)
    eid = app.post("/api/entries", {"colonyId": cid, "date": ""})["id"]
    heute = datetime.now().strftime("%Y-%m-%d")
    assert app.get(f"/api/entries?colonyId={cid}")[0]["date"] == heute
    app.put(f"/api/entries/{eid}", {"date": "2026-01-02"})
    app.put(f"/api/entries/{eid}", {"date": "", "notes": "x"})
    e = app.get(f"/api/entries?colonyId={cid}")[0]
    assert (e["date"], e["notes"]) == ("2026-01-02", "x")


def test_milbenzahl_entfernen_laesst_eintrag_und_foto_stehen(app):
    cid = _volk(app)
    pid = app.json("POST", "/api/photos", raw=b"\xff\xd8x", content_type="image/jpeg")["id"]
    app.post("/api/entries", {"colonyId": cid, "date": "2026-12-01", "type": "Durchsicht / Kontrolle",
                              "notes": "wichtig", "varroaCount": "12", "varroaAnts": True,
                              "photos": [{"id": pid, "caption": ""}]})
    it = app.get("/api/entries/varroa")[0]
    app.put(f"/api/entries/{it['id']}", {**it, "varroaCount": "", "varroaAnts": 0})
    assert app.get("/api/entries/varroa") == []
    e = app.get(f"/api/entries?colonyId={cid}")[0]
    assert e["notes"] == "wichtig" and e["photos"][0]["id"] == pid
    assert os.path.exists(os.path.join(app.server.PHOTO_DIR, pid + ".jpg"))


def test_geloeschtes_produkt_bleibt_in_der_auswertung_honig(app):
    p = next(x for x in app.get("/api/honey_products") if x["name"] == "Raps 500g")
    app.post("/api/honey_sales", {"date": "2026-12-01", "total": 36, "items": [
        {"productId": p["id"], "productName": "Raps 500g", "qty": 4, "unitPrice": 9},
        {"productId": "anderes", "productName": "Met", "qty": 1, "unitPrice": 0}]})
    app.delete(f"/api/honey_products/{p['id']}")
    raps, met = app.get("/api/honey_sales")[0]["items"]
    assert (raps["sizeGrams"], raps["kind"], raps["qty"], raps["unitPrice"]) == (500, "honig", 4, 9)
    assert "kind" not in met


def _sende(app, pfad, groesse):
    """Schickt den Body komplett und liest erst dann die Antwort (wie ein Browser)."""
    with socket.create_connection(("127.0.0.1", app.httpd.server_port), timeout=30) as s:
        s.sendall(f"POST {pfad} HTTP/1.1\r\nHost: x\r\nContent-Length: {groesse}\r\n\r\n".encode())
        block = b"a" * 65536
        while groesse > 0:
            s.sendall(block[:groesse])
            groesse -= len(block)
        return s.makefile("rb").read()


def test_meldung_datei_zu_gross_kommt_an(app):
    antwort = _sende(app, "/api/photos", app.server.UPLOAD_MAX_BYTES + 1_000_000)
    assert b" 413 " in antwort and "Datei zu groß" in json.loads(antwort.split(b"\r\n\r\n", 1)[1])["error"]
    assert os.listdir(app.server.PHOTO_DIR) == []


def test_upload_ohne_anmeldung_bekommt_403(app, monkeypatch):
    monkeypatch.setattr(app.server, "ZUGANG_DEAKTIVIERT", False)
    app.server.setze_zugang_passwort("test1234")
    assert b" 403 " in _sende(app, "/api/photos", 3_000_000)


def test_anmeldeformular_liest_keine_riesigen_daten(app, monkeypatch):
    monkeypatch.setattr(app.server, "ZUGANG_DEAKTIVIERT", False)
    app.server.setze_zugang_passwort("test1234")
    # nur der Kopf: der Server darf auf den Rest gar nicht warten
    with socket.create_connection(("127.0.0.1", app.httpd.server_port), timeout=10) as s:
        s.sendall(b"POST /login HTTP/1.1\r\nHost: x\r\nContent-Length: 500000000\r\n\r\n")
        assert "Falsches Passwort".encode() in s.makefile("rb").read()
    ok = app.request("POST", "/login", raw=b"passwort=test1234", content_type="application/x-www-form-urlencoded")
    assert "beetown_zugang" in str(ok[2]) or ok[0] in (200, 401)


# ---------- app.js: Funktionen einzeln in Node ----------

def _js(namen, ausdruck):
    with open(os.path.join(PROJEKT, "static", "app.js"), encoding="utf-8") as f:
        quelle = f.read()
    teile = []
    for n in namen:
        m = re.search(rf"^(?:async )?function {n}\(.*?^}}\n|^const {n} = .*?;\n", quelle, re.S | re.M)
        assert m, n
        teile.append(m.group(0))
    code = "\n".join(teile) + f"\n(async()=>console.log(JSON.stringify(await (async()=>{{{ausdruck}}})())))();"
    erg = subprocess.run(["node", "-e", code], capture_output=True, text=True, timeout=30)
    assert erg.returncode == 0, erg.stderr
    return json.loads(erg.stdout)


braucht_node = pytest.mark.skipif(not shutil.which("node"), reason="Node fehlt")


@braucht_node
def test_geldbetraege():
    eingaben = ["1.250", "12.500", "1.250,00", "1250", "12,99", "12.99", "0.500", "9.5", "1.250.000", "1.250 €", "-1.250"]
    erg = _js(["parseDecimal", "parseGeld"], f"return {json.dumps(eingaben)}.map(parseGeld)")
    assert erg == [1250, 12500, 1250, 1250, 12.99, 12.99, 0.5, 9.5, 1250000, 1250, -1250]
    assert _js(["parseDecimal"], "return parseDecimal('1.250')") == 1.25  # kg/Liter unveraendert


@braucht_node
def test_futterstaffel_ohne_rundungsfehler():
    assert _js(["fehltKg", "fuetterLiterFor"], """
        const t={x:[{max:5,liter:1},{max:8,liter:2},{liter:4}]}; let falsch=0;
        for(let c=100;c<500;c++) for(const d of [50,80]) {
          const l=fuetterLiterFor(fehltKg((c+d)/10, c/10),'x',t); if(l!==(d===50?1:2)) falsch++; }
        return falsch""") == 0


@braucht_node
def test_ueberfaellige_erinnerung_springt_hinter_heute():
    erg = _js(["addDays", "computeNextDueDate", "markReminderDone"], """
        globalThis.todayInput=()=>'2026-12-23'; globalThis.apiFehler=(m)=>new Error(m);
        const log=[]; globalThis.api=async(m,p,b)=>{log.push([m,b?b.dueDate:null]);};
        const basis={id:'1',repeatWeekdays:[],repeatIntervalWeeks:1,repeatMonthDay:31};
        await markReminderDone({...basis,repeatMode:'interval',dueDate:'2026-12-01'});
        await markReminderDone({...basis,repeatMode:'interval',dueDate:'2026-12-23'});
        await markReminderDone({...basis,repeatMode:'interval',dueDate:'2026-12-25'});
        await markReminderDone({...basis,repeatMode:'monthday',dueDate:'2026-09-30'});
        await markReminderDone({...basis,repeatMode:'none',dueDate:'2026-12-01'});
        try{ await markReminderDone({...basis,repeatMode:'interval',repeatIntervalWeeks:0,dueDate:'2026-12-01'}); }
        catch(e){ log.push('abgelehnt'); }
        return log""")
    assert erg == [["PUT", "2026-12-29"], ["PUT", "2026-12-30"], ["PUT", "2027-01-01"],
                   ["PUT", "2026-12-31"], ["DELETE", None], "abgelehnt"]
