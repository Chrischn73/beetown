"""Volk wiederherstellen, wenn der Name schon vergeben ist."""
import json

from test_api import _volk
from test_v2965 import _js, braucht_node


def test_wiederherstellen_mit_neuem_namen(app):
    aid, cid = _volk(app)
    def runde(body):
        app.post(f"/api/colonies/{cid}/archive")
        app.post(f"/api/colonies/{cid}/restore", {"apiaryId": aid, **body})
        c = app.get(f"/api/colonies/{cid}")
        assert not c["archived"]
        return c["name"]
    assert runde({}) == "1" and runde({"name": "  "}) == "1"
    assert runde({"name": " 1 alt "}) == "1 alt"


@braucht_node
def test_gleichnamige_voelker():
    v = [{"id": "a", "name": "Volk 2"}, {"id": "b", "name": " volk  2 "}, {"id": "c", "name": "Volk 22"}, {"id": "d", "name": ""}]
    f = lambda n: [c["id"] for c in _js(["gleichnamigeVoelker"], f"return gleichnamigeVoelker({json.dumps(v)}, {json.dumps(n)})")]
    assert f("Volk 2") == ["a", "b"] and f("Volk 3") == [] and f(" ") == []
