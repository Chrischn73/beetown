"""Abrufabstand der Waagen aus den Einstellungen (seit v3.0.05)."""
import os
import re
import threading
import time

import pytest


def setzen(app, wert): app.post("/api/settings", {"waagenIntervall": wert})


def test_vorgabe_eine_stunde(app): assert app.server.waagen_intervall_s() == 3600


@pytest.mark.parametrize("wert,sekunden", [("15", 900), ("45", 2700), ("120", 7200), ("1440", 86400)])
def test_eingestellter_wert(app, wert, sekunden):
    setzen(app, wert)
    assert app.server.waagen_intervall_s() == sekunden


@pytest.mark.parametrize("wert", ["", "0", "-15", "1", "17", "abc", "None", "99999"])
def test_ungueltiger_wert_gilt_als_vorgabe(app, wert):
    setzen(app, wert)
    assert app.server.waagen_intervall_s() == 3600


def test_auswahl_in_der_app_passt_zum_server(app):
    with open(os.path.join(os.path.dirname(app.server.__file__), "static", "app.js"), encoding="utf-8") as f: js = f.read()
    block = re.search(r"const WAAGEN_INTERVALLE = (.*?);\n", js, re.S).group(1)
    minuten = [int(m) for m in re.findall(r"\[(\d+),'", block)]
    stunden = [int(h) * 60 for h in re.search(r"\.\.\.\[([\d,]+)\]", block).group(1).split(",")]
    assert tuple(minuten + stunden) == app.server.WAAGEN_INTERVALLE_MIN


def warten(app, vergangen):
    """Wartet im Hintergrund, der letzte Abruf war vor `vergangen` Sekunden."""
    t = threading.Thread(target=app.server.waagen_warten, args=(time.monotonic() - vergangen,), daemon=True)
    t.start()
    return t


def test_abgelaufen_wartet_nicht(app):
    t = warten(app, 3601); t.join(2)
    assert not t.is_alive()


def test_kuerzeres_intervall_gilt_sofort(app):
    t = warten(app, 20 * 60); t.join(0.3)
    assert t.is_alive()                 # 20 von 60 Minuten um
    setzen(app, "30"); t.join(0.3)
    assert t.is_alive()                 # 20 von 30 Minuten um
    setzen(app, "15"); t.join(2)
    assert not t.is_alive()             # laengst faellig


def test_laengeres_intervall_verschiebt_den_abruf(app):
    t = warten(app, 3599.3)
    setzen(app, "120"); t.join(1.5)
    assert t.is_alive()
    setzen(app, "15"); t.join(2)
    assert not t.is_alive()


def test_wiederherstellung_uebernimmt_das_intervall(app):
    setzen(app, "15")
    sicherung = app.get("/api/backup")
    setzen(app, "1440")
    t = warten(app, 20 * 60); t.join(0.3)
    assert t.is_alive()
    app.post("/api/restore", sicherung); t.join(2)
    assert app.server.waagen_intervall_s() == 900 and not t.is_alive()
