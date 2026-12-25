"""Abfuellprotokoll auf dem iPhone in richtiger Groesse (v2.9.75)."""
from test_v2965 import _js, braucht_node
from test_v2970 import BAUSTEINE, HILFEN


def _protokoll(iphone):
    return _js(BAUSTEINE + ["dreiViertel"], HILFEN + f"globalThis.istIPhone=()=>{iphone};"
               "return abfuellDruckHTML({lot:'STF 24.07.2025'},[],false,'')")


@braucht_node
def test_iphone_druckt_drei_viertel_der_masse():
    assert _js(["dreiViertel"], "return dreiViertel('a{width:10.5cm;margin:2cm 0 0 auto;border:1px solid #999}')") == \
        "a{width:7.875cm;margin:1.5cm 0 0 auto;border:0.75px solid #999}"
    iphone, pc = _protokoll("true"), _protokoll("false")
    assert "@media print{" in iphone and "width:7.875cm;min-height:7.875cm" in iphone
    assert iphone.index("width:10.5cm") < iphone.index("width:7.875cm")      # spaetere Regel gewinnt
    assert "7.875cm" not in pc and "width:10.5cm;min-height:10.5cm" in pc


@braucht_node
def test_werte_brechen_nicht_nach_jedem_zeichen_um():
    assert "overflow-wrap:anywhere" not in _protokoll("false")
