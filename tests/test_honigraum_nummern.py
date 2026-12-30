"""Honigraum-Nummern in Voelkerliste, "Alle Voelker" und Ausdruck."""
import json
import os
import re
import shutil
import subprocess

import pytest

APP_JS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "static", "app.js")


@pytest.mark.skipif(not shutil.which("node"), reason="node fehlt")
@pytest.mark.parametrize("an,text", [(True, " (03, 07)"), (False, "")])
def test_nummern_folgen_der_einstellung(an, text):
    with open(APP_JS, encoding="utf-8") as f:
        code = re.search(r"function parseHR[\s\S]*?\n}\n[\s\S]*?function hrCountBadge[\s\S]*?\n}", f.read()).group(0)
    volk = json.dumps({"honigRaeume": json.dumps([{"nr": "07"}, {"nr": "03"}])})
    js = f"""const window={{_showHrNrs:{json.dumps(an)}}}, esc=String; {code}
    const v={volk};
    console.log(JSON.stringify([hrNummernText(parseHR(v)), hrCountBadge(v,'all-badge all-hr'), hrCountBadge({{}})]));"""
    nummern, badge, leer = json.loads(subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout)
    assert nummern == text
    assert "🍯 2" in badge and 'class="all-badge all-hr"' in badge
    assert ("hr-nrs" in badge) is an
    assert leer == ""


@pytest.mark.skipif(not shutil.which("node"), reason="node fehlt")
def test_honigraum_ohne_nummer():
    with open(APP_JS, encoding="utf-8") as f:
        code = re.search(r"function hrNachEintrag[\s\S]*?\n}", f.read()).group(0)

    def f(hrs, alt, neu):
        js = f"const HR_MAX=8; {code}; console.log(JSON.stringify(hrNachEintrag({json.dumps(hrs)},{json.dumps(alt)},{json.dumps(neu)})))"
        return json.loads(subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout)

    mai, juni = {"nr": "--", "date": "2026-05-01"}, {"nr": "--", "date": "2026-06-01"}
    nr5 = {"nr": "05", "date": "2026-05-01"}
    assert f([], None, mai)["hrs"] == [mai]
    assert f([mai], None, juni)["hrs"] == [juni, mai]                      # mehrere ohne Nummer
    assert f([mai], None, mai)["hrs"] == [mai, mai]                        # auch am selben Tag
    assert f([juni, mai], mai, None)["hrs"] == [juni]                      # nur der eigene geht
    assert f([mai, mai], mai, None)["hrs"] == [mai]
    assert f([juni, mai], mai, mai)["geaendert"] is False
    assert f([juni], mai, mai)["geaendert"] is False                       # laengst geerntet
    assert f([juni, mai], mai, nr5)["hrs"] == [juni, nr5]                  # Nummer nachgetragen
    assert f([juni, nr5], nr5, mai)["hrs"] == [juni, mai]
    assert f([{"nr": "", "date": "2026-05-01"}], mai, None)["hrs"] == []   # Nummer im Volk geleert
    # Nummer schon am Volk: wird trotzdem gezaehlt (gefragt wird vorher im Fenster)
    neu5 = {"nr": "05", "date": "2026-06-01"}
    assert f([nr5], None, neu5) == {"hrs": [neu5, nr5], "geaendert": True}
    assert f([neu5, nr5], neu5, None)["hrs"] == [nr5]
    assert f([juni, nr5], juni, neu5)["hrs"] == [neu5, nr5]


@pytest.mark.skipif(not shutil.which("node"), reason="node fehlt")
def test_doppelte_nummer_wird_gefunden():
    with open(APP_JS, encoding="utf-8") as f:
        text = f.read()
    code = "\n".join(re.search(rf"function {n}\([\s\S]*?\n}}", text).group(0) for n in ("parseHR", "hrTreffer"))

    def volk(i, *hrs):
        return {"id": i, "name": f"Volk {i}", "apiaryName": "Wald", "honigRaeume": json.dumps([{"nr": n, "date": d} for n, d in hrs])}

    voelker = [volk("a", ("07", "2026-05-01"), ("--", "2026-05-01")), volk("b", ("7", "2026-05-02"), ("A1", "")), {"id": "c"}]

    def f(nr, ohne=None):
        js = f"{code}; console.log(JSON.stringify(hrTreffer({json.dumps(voelker)},{json.dumps(nr)},{json.dumps(ohne)}).map(t=>t.id)))"
        return json.loads(subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout)

    assert f("07") == f("7") == ["a", "b"] and f("a1") == ["b"]
    assert f("--") == f("") == f("70") == []
    assert f("07", {"id": "a", "nr": "07", "date": "2026-05-01"}) == ["b"]  # der eigene zaehlt nicht
