"""Imkerei-Angaben auf Ausdrucken, Etikettenschrift einstellbar, Nachweis der Schriftgroesse (v2.9.76)."""
import json
import re
import struct
import urllib.parse
import zlib

from test_v2965 import _js, braucht_node

ZEILEN = {"z1": "Sommertracht flüssig aus", "z2": "Petersfehn II / Deutschland", "z3": "MHD 24.12.2028"}


def _holen(app, was, **mehr):
    return app.request("GET", f"/api/{was}?" + urllib.parse.urlencode({**ZEILEN, **mehr}))


def _schrift(pdf):
    m = re.search(rb"<</Length (\d+)/Length1 (\d+)/Filter/FlateDecode>>\nstream\n", pdf)
    ttf = zlib.decompress(pdf[m.end():m.end() + int(m[1])])
    assert len(ttf) == int(m[2])
    return {ttf[12 + 16*i:16 + 16*i].decode(): ttf[slice(*(lambda o, l: (o, o + l))(*struct.unpack(">II", ttf[20 + 16*i:28 + 16*i])))]
            for i in range(struct.unpack(">H", ttf[4:6])[0])}


def test_schrift_ist_eingebettet_und_die_x_hoehe_stimmt(app):
    pdf = _holen(app, "etiketten.pdf")[1]
    tabellen = _schrift(pdf)
    einheiten = struct.unpack(">H", tabellen["head"][18:20])[0]
    x_hoehe = struct.unpack(">h", tabellen["OS/2"][86:88])[0]
    assert (x_hoehe, einheiten) == (1082, 2048) and app.server.ETIKETT_X_HOEHE == x_hoehe / einheiten
    zeilen = json.loads(_holen(app, "etiketten_groesse")[1])
    assert [z["pt"] for z in zeilen] == [6.5] * 3 and all(1.2 < z["xMm"] < 1.22 for z in zeilen)


def test_schriftgroesse_einstellbar(app):
    for pt in ("6.6", "7.2"):
        assert set(re.findall(rb"/F1 ([\d.]+) Tf", _holen(app, "etiketten.pdf", pt=pt)[1])) == {b"%.2f" % float(pt)}
    # 8 pt passt beim langen Ort nicht: Nachweis und PDF nennen dieselbe kleinere Schrift
    zeilen = json.loads(_holen(app, "etiketten_groesse", pt="8")[1])
    im_pdf = [float(g) for g in re.findall(rb"/F1 ([\d.]+) Tf", _holen(app, "etiketten.pdf", pt="8")[1])]
    assert [z["pt"] for z in zeilen] == im_pdf and im_pdf[1] < 8 == im_pdf[2]
    for falsch in ("6.4", "8.1", "nan", "abc"):
        assert _holen(app, "etiketten.pdf", pt=falsch)[0] == _holen(app, "etiketten_groesse", pt=falsch)[0] == 400


@braucht_node
def test_gemerkte_schriftgroesse():
    assert _js(["etikettPt"], "return [undefined,'x','6.4','6.5','6.7','8','9'].map(v=>etikettPt({etikettPt:v}))") == [
        6.5, 6.5, 6.5, 6.5, 6.7, 8, 6.5]


HILFEN = """globalThis.esc=t=>String(t).replace(/</g,'&lt;');globalThis.DRUCK_FUSS='';globalThis.istIPhone=()=>false;
globalThis.fmtDate=globalThis.todayInput=()=>'';globalThis.BEETOWN_LOGO='<svg></svg>';globalThis.getApiaryName=()=>'Imkerei Muster';"""


@braucht_node
def test_nachweis_behauptet_nichts_falsches():
    def nachweis(*mm):
        zeilen = json.dumps([{"text": "a<b", "pt": 6.5, "xMm": m} for m in mm])
        html = _js(["etikettNachweisHTML", "zahlText", "xUrteil", "LMIV_X_MM", "IMKEREI_CSS"],
                   HILFEN + f"return etikettNachweisHTML({zeilen},'KOPF')")
        assert "a&lt;b" in html and "KOPF" in html
        return re.search(r'class="fazit">(.*?)</p>', html)[1]
    assert nachweis(1.3, 1.2115) == "Kleinste x-Höhe: 1,212 mm. Anforderung von 1,2 mm: erfüllt."
    assert nachweis(1.3, 1.19).endswith("1,2 mm: nur bei Packungen unter 80 cm² erfüllt.")
    assert nachweis(.8).endswith("1,2 mm: nicht erfüllt.")


@braucht_node
def test_imkerei_kopf_ohne_leere_felder():
    def kopf(**s):
        return _js(["imkereiKopf"], HILFEN + f"return imkereiKopf({json.dumps(s)})")
    voll = kopf(betriebInhaber="E. Muster", betriebAdresse="Weg 1\n12345 <Ort", betriebRegisternummer="123456789012")
    assert "<strong>Imkerei Muster</strong><br>E. Muster<br>Weg 1<br>12345 &lt;Ort<br>Registernummer: 123456789012" in voll
    assert kopf(betriebAdresse="  ").endswith("<strong>Imkerei Muster</strong></div>")


def test_angaben_sind_im_backup(app):
    app.post("/api/settings", {"betriebInhaber": "E. Muster", "etikettPt": "6.7"})
    sicherung = app.get("/api/backup")
    app.post("/api/settings", {"betriebInhaber": "", "etikettPt": ""})
    app.post("/api/restore", sicherung)
    s = app.get("/api/settings")
    assert (s["betriebInhaber"], s["etikettPt"]) == ("E. Muster", "6.7")
