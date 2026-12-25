"""Erwaermung im Waermeschrank und im Wasserbad, je mit Temperatur und Dauer (v2.9.78)."""
import json

from test_v2965 import _js, braucht_node
from test_v2967 import _los
from test_v2970 import BAUSTEINE, HILFEN

SCHRANK = {"womit": "Wärmeschrank", "grad": 38, "minuten": 1445}
BAD = {"womit": "Wasserbad", "grad": 40.5, "minuten": 0}


def _lesen(an, *eingaben):
    e = [dict(zip(("womit", "grad", "std", "min"), x)) for x in eingaben]
    return _js(["parseDecimal", "waermeLesen"], f"return waermeLesen({json.dumps(an)},{json.dumps(e)})")


@braucht_node
def test_eingabe():
    erg = _lesen(True, ("Wärmeschrank", "38", "24", "5"), ("Wasserbad", "40,5 °C", "0", "0"))
    assert erg["warmed"] is True and json.loads(erg["warming"]) == [SCHRANK, BAD]
    assert _lesen(False, ("Wasserbad", "38", "1", "0")) == {"warmed": False, "warming": "", "warmTempC": 0, "warmMethod": ""}
    assert "womit" in _lesen(True)
    for grad in ("", "380", "abc"):
        assert "für Wasserbad" in _lesen(True, ("Wärmeschrank", "38", "0", "0"), ("Wasserbad", grad, "0", "0")), grad


@braucht_node
def test_alte_angabe_aus_v2977_bleibt_lesbar():
    alt = "{warmed:1,warmTempC:38.5,warmMethod:'Wasserbad',warming:null}"
    assert _js(["waermeListe"], f"return [waermeListe({alt}),waermeListe(null),waermeListe({{warmed:0,warming:'[1]'}})]") == [
        [{"womit": "Wasserbad", "grad": 38.5, "minuten": 0}], [], []]


@braucht_node
def test_text_und_protokoll():
    assert _js(["waermeText"], "return [0,5,60,1445].map(m=>waermeText({womit:'Wasserbad',grad:40.5,minuten:m}))") == [
        "Wasserbad: 40,5\u00a0°C", "Wasserbad: 40,5\u00a0°C, 5\u00a0min", "Wasserbad: 40,5\u00a0°C, 1\u00a0h", "Wasserbad: 40,5\u00a0°C, 24\u00a0h\u00a05\u00a0min"]
    los = json.dumps({"lot": "ST 1", "warmed": 1, "warming": json.dumps([SCHRANK, BAD])})
    html = _js(BAUSTEINE + ["waermeListe", "waermeText"], HILFEN + f"return abfuellDruckHTML({los},[],false,'')")
    assert "✓</span> Wärmeschrank: 38\u00a0°C, 24\u00a0h\u00a05\u00a0min<br>Wasserbad: 40,5\u00a0°C</td>" in html


def test_speichern_und_backup(app):
    lid = _los(app); text = json.dumps([SCHRANK, BAD])
    app.put(f"/api/honey_lots/{lid}", {"warmed": True, "warming": text})
    sicherung = app.get("/api/backup")
    app.put(f"/api/honey_lots/{lid}", {"warmed": False, "warming": ""})
    app.post("/api/restore", sicherung)
    l = app.get("/api/honey_lots")[0]
    assert (l["warmed"], l["warming"]) == (1, text)
