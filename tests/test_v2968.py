"""Abfuellung (v2.9.68): Der Abfueller bekommt nur die Eimer von heute, aeltere stehen nach Jahr."""
import sqlite3

from test_v2965 import _js, braucht_node
from test_v2967 import _geraet, _glas, _los, _schluessel


def _eimer(app, key):
    return [z.split("\t")[0] for z in _geraet(app, key, "GET", "/api/abfueller/eimer")[1].splitlines()]


def _morgen(app, monkeypatch, tag="2099-01-02"):
    monkeypatch.setattr(app.server, "heute", lambda: tag)


def test_nur_heute_angelegte_eimer_das_aufkleberdatum_ist_egal(app, monkeypatch):
    key = _schluessel(app)
    _los(app, "ST 23.06.2020", date="2020-06-23")
    assert _eimer(app, key) == ["ST 23.06.2020"]
    _morgen(app, monkeypatch)
    assert _geraet(app, key, "GET", "/api/abfueller/eimer") == (200, "")
    _los(app, "RA 1", date="2020-05-01")
    assert _eimer(app, key) == ["RA 1"]


def test_aelterer_eimer_wird_fuer_heute_freigegeben_auch_wenn_er_leer_war(app, monkeypatch):
    key = _schluessel(app); lid = _los(app, "ST 1")
    app.put(f"/api/honey_lots/{lid}", {"status": "done"})
    _morgen(app, monkeypatch)
    app.put(f"/api/honey_lots/{lid}", {"fillDay": "2099-01-02", "status": "active"})
    assert _eimer(app, key) == ["ST 1"]
    l = app.get("/api/honey_lots")[0]
    assert (l["lot"], l["amountKg"], l["buckets"], l["date"]) == ("ST 1", 25, 2, "2025-06-12")   # sonst nichts geaendert
    app.put(f"/api/honey_lots/{lid}", {"notes": "x"})                                            # Bearbeiten nimmt ihn nicht weg
    assert _eimer(app, key) == ["ST 1"]
    _morgen(app, monkeypatch, "2099-01-03")
    assert _eimer(app, key) == []


def test_glaeser_kommen_auch_fuer_eimer_von_gestern_an(app, monkeypatch):
    key = _schluessel(app); _los(app)
    _morgen(app, monkeypatch)
    assert _geraet(app, key, "POST", "/api/abfueller/glas", _glas(1))[0] == 200
    assert app.get("/api/honey_lots")[0]["glasses"] == 1


def test_migration_nimmt_den_anlegetag(app):
    lid = _los(app)
    con = sqlite3.connect(app.server.DB_PATH)
    con.execute("ALTER TABLE honey_lots DROP COLUMN fillDay")
    con.execute("UPDATE honey_lots SET createdAt='2026-06-30T22:30:00.123456+00:00' WHERE id=?", (lid,))
    con.commit(); con.close()
    app.server.init_db()
    erwartet = sqlite3.connect(":memory:").execute("SELECT date('2026-06-30T22:30:00+00:00','localtime')").fetchone()[0]
    assert app.get("/api/honey_lots")[0]["fillDay"] == erwartet
    app.put(f"/api/honey_lots/{lid}", {"fillDay": "2026-07-05"})
    app.server.init_db()                                                 # zweiter Start aendert nichts mehr
    assert app.get("/api/honey_lots")[0]["fillDay"] == "2026-07-05"


@braucht_node
def test_gruppen_heute_oben_rest_nach_jahr():
    r = _js(["abfuellGruppen"], """const g=abfuellGruppen([
      {lot:'a',date:'2025-06-01',fillDay:'2026-12-23',status:'active'},
      {lot:'b',date:'2026-06-01',fillDay:'2026-12-22',status:'active'},
      {lot:'c',date:'2025-06-01',fillDay:'2026-12-23',status:'done'},
      {lot:'',date:'',fillDay:'2026-01-01',status:'active'},
      {lot:'d',date:'',createdAt:'2024-01-01T10:00:00',fillDay:null,status:'active'}],'2026-12-23');
      return [g.oben.map(l=>l.lot), g.jahre.map(j=>[j.jahr,j.lose.map(l=>l.lot)])]""")
    assert r == [["a", ""], [["2026", ["b"]], ["2025", ["c"]], ["2024", ["d"]]]]
