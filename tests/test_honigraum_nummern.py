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
