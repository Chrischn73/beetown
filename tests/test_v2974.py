"""Etikettendruck verschieben, Schrift 6,5 pt (v2.9.74)."""
import re
import urllib.parse

from test_v2965 import _js, braucht_node


def _pdf(app, **versatz):
    return app.request("GET", "/api/etiketten.pdf?" + urllib.parse.urlencode(
        {"z1": "Sommertracht flüssig aus", "z2": "Petersfehn II / Deutschland", "z3": "MHD 24.12.2028", **versatz}))


def _stellen(pdf):
    return [(float(x), float(y)) for x, y in re.findall(rb"1 0 0 1 ([\d.]+) ([\d.]+) Tm", pdf)]


def test_alle_etiketten_wandern_gleich_weit(app):
    ohne = _pdf(app)[1]
    assert set(re.findall(rb"/F1 ([\d.]+) Tf", ohne)) == {b"6.50"}
    mit = _stellen(_pdf(app, rechts="-1.8", runter="0.4")[1])
    assert len(mit) == 405
    for (x0, y0), (x1, y1) in zip(_stellen(ohne), mit):
        assert abs((x1 - x0) * 25.4 / 72 + 1.8) < 0.01 and abs((y0 - y1) * 25.4 / 72 - 0.4) < 0.01


def test_falscher_versatz_wird_abgelehnt(app):
    for falsch in ("5.1", "-6", "nan", "inf", "abc"):
        assert _pdf(app, rechts=falsch)[0] == 400, falsch
        assert _pdf(app, runter=falsch)[0] == 400, falsch


@braucht_node
def test_gemerkter_versatz():
    assert _js(["etikettVersatz"], """return [undefined,'kaputt','null','{"rechts":-1.8,"runter":0}','{"rechts":99}']
        .map(v=>etikettVersatz({etikettVersatz:v}))""") == [
        {"rechts": 0, "runter": 0}] * 3 + [{"rechts": -1.8, "runter": 0}, {"rechts": 0, "runter": 0}]
    opt = _js(["versatzOptionen"], "return versatzOptionen(-1.8,'nach links','nach rechts')")
    assert opt.count("<option") == 51 and opt.count("selected") == 1
    assert '<option value="-1.8" selected>1,8 mm nach links</option>' in opt
