"""Fehlerbehebungen aus v2.9.66: Server-Seite und reine Rechenfunktionen aus app.js."""
import urllib.error
import urllib.request

import pytest

from test_v2965 import _js, braucht_node


def _stand(app, name="Stand A"):
    return app.post("/api/apiaries", {"name": name})["id"]


# ---------- Server ----------

def test_eintrag_fuer_geloeschtes_volk_wird_abgelehnt(app):
    cid = app.post("/api/colonies", {"apiaryId": _stand(app), "name": "1"})["id"]
    app.delete(f"/api/colonies/{cid}")
    status, text, _ = app.request("POST", "/api/entries", {"colonyId": cid, "date": "2026-12-01"})
    assert status == 404 and "Das Volk" in text.decode()
    assert app.db().execute("SELECT COUNT(*) FROM entries").fetchone()[0] == 0


def test_ruehreintrag_fuer_geloeschte_charge_wird_abgelehnt(app):
    bid = app.post("/api/honey_stir_batches", {"honeyType": "Raps"})["id"]
    app.post("/api/honey_stir_entries", {"batchId": bid, "date": "2026-12-01T10:00"})
    app.delete(f"/api/honey_stir_batches/{bid}")
    assert app.request("POST", "/api/honey_stir_entries", {"batchId": bid, "date": "2026-12-01T10:00"})[0] == 404


def test_volk_kommt_nicht_an_einen_geloeschten_standort(app):
    aid, weg = _stand(app), _stand(app, "Weg")
    cid = app.post("/api/colonies", {"apiaryId": aid, "name": "1"})["id"]
    app.delete(f"/api/apiaries/{weg}")
    assert app.request("POST", "/api/colonies", {"apiaryId": weg, "name": "2"})[0] == 404
    assert app.request("PUT", f"/api/colonies/{cid}", {"apiaryId": weg})[0] == 404
    assert app.request("POST", f"/api/colonies/{cid}/move", {"apiaryId": weg})[0] == 404
    app.post(f"/api/colonies/{cid}/archive")
    assert app.request("POST", f"/api/colonies/{cid}/restore", {"apiaryId": weg})[0] == 404
    assert app.get(f"/api/colonies/{cid}")["archived"]
    app.post(f"/api/colonies/{cid}/restore", {"apiaryId": aid})
    app.put(f"/api/colonies/{cid}", {"name": "1b"})  # ohne Standort im Diff
    v = app.get(f"/api/colonies/{cid}")
    assert (v["name"], v["apiaryId"], bool(v["archived"])) == ("1b", aid, False)


def test_zweiter_versuch_behaelt_platz_des_produkts(app):
    body = {"name": "Met", "price": 8, "active": 1, "neueId": "aabbccddeeff0011"}
    app.post("/api/honey_products", body)

    def platz():
        return next(p["sortOrder"] for p in app.get("/api/honey_products") if p["name"] == "Met")
    vorher = platz()
    app.post("/api/honey_products", body)
    assert vorher > 0 and platz() == vorher


def test_standort_umbenennen_zieht_erinnerungen_und_ernten_mit(app):
    aid, b = _stand(app), _stand(app, "B")
    for a, n in ((aid, "Stand A"), (b, "B")):
        app.post("/api/reminders", {"text": "x", "apiaryId": a, "apiaryName": n, "dueDate": "2026-12-30"})
        app.post("/api/honey_harvests", {"year": 2026, "tracht": "Raps", "menge": 5, "apiaryId": a, "apiaryName": n})
    app.put(f"/api/apiaries/{aid}", {"name": "Neu"})
    for t in ("reminders", "honey_harvests"):
        assert {r["apiaryId"]: r["apiaryName"] for r in app.get(f"/api/{t}")} == {aid: "Neu", b: "B"}


def test_logo_wird_nur_bei_aenderung_neu_geschickt(app):
    with open(app.server.LOGO_PATH, "wb") as f:
        f.write(b"\xff\xd8eins")
    _, _, kopf = app.request("GET", "/api/logo")
    etag = kopf["ETag"]
    assert etag and kopf["Cache-Control"] == "no-cache"
    anfrage = urllib.request.Request(app.url + "/api/logo", headers={"If-None-Match": etag})
    with pytest.raises(urllib.error.HTTPError) as e:
        urllib.request.urlopen(anfrage, timeout=10)
    assert e.value.code == 304
    with open(app.server.LOGO_PATH, "wb") as f:
        f.write(b"\xff\xd8zweites")
    with urllib.request.urlopen(anfrage, timeout=10) as r:
        assert r.status == 200 and r.read().endswith(b"zweites")


def _foto(app):
    return app.json("POST", "/api/photos", raw=b"\xff\xd8x", content_type="image/jpeg")["id"]


def test_fotos_bleiben_wenn_sie_nicht_mitgeschickt_werden(app):
    """Zweites Geraet speichert mit altem Stand: Notiz und Fotos vom ersten bleiben."""
    cid = app.post("/api/colonies", {"apiaryId": _stand(app), "name": "1"})["id"]
    bid = app.post("/api/honey_stir_batches", {"honeyType": "Raps"})["id"]
    for tabelle, bezug in (("entries", {"colonyId": cid}), ("honey_stir_entries", {"batchId": bid})):
        pid = _foto(app)
        eid = app.post(f"/api/{tabelle}", {**bezug, "date": "2026-12-01", "notes": "PC",
                                           "photos": [{"id": pid, "caption": ""}]})["id"]
        app.put(f"/api/{tabelle}/{eid}?teil=1", {"date": "2026-12-02"})  # so schickt es die App
        (e,) = app.get(f"/api/{tabelle}?" + "&".join(f"{k}={v}" for k, v in bezug.items()))
        assert (e["date"], e["notes"], e["photos"][0]["id"]) == ("2026-12-02", "PC", pid)
        assert app.request("GET", f"/api/photos/{pid}")[0] == 200
        app.put(f"/api/{tabelle}/{eid}", {"photos": []})
        assert app.request("GET", f"/api/photos/{pid}")[0] == 404


def test_letztes_foto_aus_altspalte_bleibt_entfernt(app):
    cid = app.post("/api/colonies", {"apiaryId": _stand(app), "name": "1"})["id"]
    eid = app.post("/api/entries", {"colonyId": cid, "date": "2020-05-01"})["id"]
    pid = _foto(app)
    con = app.db()
    con.execute("UPDATE entries SET photos=NULL, photoIds=? WHERE id=?", (f'["{pid}"]', eid))
    con.commit()
    con.close()
    assert app.get(f"/api/entries?colonyId={cid}")[0]["photos"][0]["id"] == pid
    app.put(f"/api/entries/{eid}", {"photos": []})
    assert app.get(f"/api/entries?colonyId={cid}")[0]["photos"] == []


# ---------- app.js: Funktionen einzeln in Node ----------

@braucht_node
def test_betrag_verteilen_bleibt_auf_den_cent_genau():
    erg = _js(["applyManualTotalAdjustment", "anpassungsVermerk"], "globalThis.fmtEUR=String;" + """
        const p=(id,qty,unitPrice,x={})=>({productId:id,productName:id,qty,unitPrice,...x});
        const falsch=[], summe=l=>Math.round(l.reduce((s,i)=>s+i.qty*i.unitPrice,0)*100)/100;
        const saetze=[[p('a',3,9.5),p('b',2,0)],[p('a',1,7),p('b',5,3.33),p('c',1,-2)],[p('a',7,5.99)]];
        for(const s of saetze) for(let c=0;c<6000;c+=37){
          const r=applyManualTotalAdjustment(s.map(i=>({...i})), c/100).items;
          const stueck=(l,id)=>l.filter(i=>i.productId===id).reduce((n,i)=>n+i.qty,0);
          if(summe(r)!==c/100 && !(c===0)) falsch.push([c/100,summe(r)]);
          for(const i of s) if(stueck(r,i.productId)!==i.qty) falsch.push(['Menge',c]);
          if(r.some(i=>i.productId==='b' && s[0].unitPrice===9.5 && i.unitPrice!==0)) falsch.push(['0-Euro-Posten',c]);
        }
        return falsch.slice(0,5)""")
    assert erg == []


@braucht_node
def test_betrag_verteilen_behaelt_glasgroesse():
    erg = _js(["applyManualTotalAdjustment", "anpassungsVermerk"], "globalThis.fmtEUR=String;" + """
        return applyManualTotalAdjustment([{productId:'a',productName:'Raps',qty:2,unitPrice:9,sizeGrams:500,kind:'honig'}], 15).items""")
    assert [(i["qty"], i["unitPrice"], i["sizeGrams"], i["kind"]) for i in erg] == [(1, 6, 500, "honig"), (1, 9, 500, "honig")]


@braucht_node
def test_monatliche_erinnerung_nimmt_termin_im_selben_monat():
    erg = _js(["addDays", "computeNextDueDate"], """
        const f=(dueDate,repeatMonthDay)=>computeNextDueDate({repeatMode:'monthday',dueDate,repeatMonthDay});
        return [f('2026-12-05',20), f('2026-12-20',20), f('2026-12-25',20), f('2027-02-10',31), f('2027-01-31',31)]""")
    assert erg == ["2026-12-20", "2027-01-20", "2027-01-20", "2027-02-28", "2027-02-28"]


@braucht_node
def test_betrag_nach_tippfehler_korrigiert_stellt_preise_wieder_her():
    erg = _js(["applyManualTotalAdjustment", "anpassungsVermerk"], """
        globalThis.fmtEUR=String;
        const start=[{productId:'a',productName:'a',qty:2,unitPrice:9},{productId:'b',productName:'b',qty:1,unitPrice:2.5},{productId:'c',productName:'c',qty:1,unitPrice:0}];
        const lauf=(...b)=>b.reduce((l,x)=>applyManualTotalAdjustment(l,x).items,start);
        const kurz=l=>l.map(i=>[i.productId,i.qty,i.unitPrice]);
        return {zurueck:[1.8,0,205].map(t=>JSON.stringify(lauf(t,20.5))===JSON.stringify(start)),
                umweg:JSON.stringify(lauf(1.8,205,0,12))===JSON.stringify(lauf(12)), zwoelf:kurz(lauf(12))}""")
    assert erg["zurueck"] == [True, True, True] and erg["umweg"]
    assert erg["zwoelf"] == [["a", 1, 0.5], ["a", 1, 9], ["b", 1, 2.5], ["c", 1, 0]]
