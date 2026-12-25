"""Eimer-Kennung aus Sorte und Datum, MHD der Etiketten beim Eimer, Suche (v2.9.82)."""
import json

from test_v2965 import _js, braucht_node
from test_v2967 import _los
from test_v2970 import BAUSTEINE, HILFEN

B = "STF 24.07.2025"


@braucht_node
def test_doppelte_kennung_bekommt_naechste_freie_nummer():
    def frei(*vorhanden, eigene=""):
        lose = json.dumps([{"id": str(i), "lot": lot} for i, lot in enumerate(vorhanden)])
        return _js(["losFrei"], f"return losFrei('{B}',{lose},'{eigene}')")
    assert frei() == B
    assert frei("ST 24.07.2025") == B
    assert frei(B) == B + " / 2"
    assert frei(B, B + " / 2") == B + " / 3"
    assert frei(B, B + " / 3") == B + " / 2"
    assert frei(B, eigene="0") == B                        # der Eimer selbst zählt nicht


@braucht_node
def test_nur_selbst_gebildete_kennung_folgt_dem_datum():
    erg = _js(["losAutomatisch"], f"return ['{B}','{B} / 2','{B} / 12','{B} B','{B} / x','Eimer 7'].map(l => losAutomatisch(l,'{B}'))")
    assert erg == [True, True, True, False, False, False]


def test_server_nimmt_kennung_mit_schraegstrich(app):
    _los(app, B)
    _los(app, B + " / 2")
    assert {l["lot"] for l in app.get("/api/honey_lots")} >= {B, B + " / 2"}


STUB = """const los = %s, gesendet = [];
globalThis.apiGet = async () => [los]; globalThis.todayInput = () => '2026-12-25';
globalThis.api = async (m, pfad, w) => { gesendet.push([m, pfad, w]); };
"""


def _merken(los, ort, mhd):
    return _js(["mhdListe", "etikettMerken"], STUB % json.dumps(los) + f"await etikettMerken('a','{ort}','{mhd}'); return gesendet")


@braucht_node
def test_etikettendruck_merkt_ort_und_mhd():
    [[art, pfad, werte]] = _merken({"id": "a", "place": "", "mhd": ""}, "Musterdorf", "2028-12-25")
    assert (art, pfad, werte["place"]) == ("PUT", "./api/honey_lots/a", "Musterdorf")
    erstes = {"mhd": "2028-12-25", "druck": "2026-12-25"}
    assert json.loads(werte["mhd"]) == [erstes]
    # zweites MHD kommt dazu, Nachdruck aendert nichts
    alt = {"id": "a", "place": "Musterdorf", "mhd": json.dumps([{"mhd": "2028-12-01", "druck": "2026-12-01"}])}
    [[_, _, werte]] = _merken(alt, "Musterdorf", "2028-12-25")
    assert set(werte) == {"mhd"} and [e["mhd"] for e in json.loads(werte["mhd"])] == ["2028-12-01", "2028-12-25"]
    assert _merken(alt, "Musterdorf", "2028-12-01") == []


def test_mhd_bleibt_beim_bearbeiten_erhalten(app):
    lid = _los(app)
    mhd = json.dumps([{"mhd": "2028-12-25", "druck": "2026-12-25"}])
    app.put(f"/api/honey_lots/{lid}", {"mhd": mhd})
    app.put(f"/api/honey_lots/{lid}", {"notes": "x"})
    los = app.get("/api/honey_lots")[0]
    assert (los["mhd"], los["notes"]) == (mhd, "x")


@braucht_node
def test_mhd_steht_im_protokoll():
    los = json.dumps({"lot": "ST 1", "mhd": json.dumps([{"mhd": "2028-12-25", "druck": "2026-12-25"}, {"mhd": "2029-01-05", "druck": ""}])})
    html = _js(BAUSTEINE, HILFEN + f"return abfuellDruckHTML({los},[],false,'')")
    assert '<th>Los / MHD</th><td>2028-12-25 (gedruckt 2026-12-25)<br>2029-01-05<br><div class="etikett">' in html


@braucht_node
def test_suche_nach_mhd_eimer_und_sorte():
    lose = json.dumps([
        {"id": "a", "lot": B, "honeyType": "Sommertracht Flüssig", "mhd": json.dumps([{"mhd": "2028-12-25"}, {"mhd": "2029-01-05"}])},
        {"id": "b", "lot": "FT 01.06.2025", "honeyType": "Frühtracht", "mhd": ""}])
    fragen = ["25.12.2028", "25.12.28", "5.1.2029", "stf", "FLÜSSIG 25.12.2028", "früh", "1.6.2025", "24.12.2028", "früh 25.12.2028"]
    erg = _js(["mhdListe", "abfuellSuche"], f"return {json.dumps(fragen)}.map(f => abfuellSuche({lose},f).map(l => l.id).join(''))")
    assert erg == ["a", "a", "a", "a", "a", "b", "b", "", ""]
