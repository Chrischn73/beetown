"""Links zum Setup-Portal, wenn BeeTown ueber https hinter einem Proxy laeuft (v2.9.71)."""
import ipaddress

from test_v2965 import _js, braucht_node


def test_platform_nennt_die_adresse_im_heimnetz(app):
    ip = app.get("/api/platform")["lanIp"]
    assert ip == "" or ipaddress.ip_address(ip).version == 4


@braucht_node
def test_setup_links():
    def url(protokoll, name, ziel):
        return _js(["setupPortalUrl"], "globalThis.location={protocol:'%s',hostname:'%s'};return setupPortalUrl(%s,'/backup')" % (protokoll, name, ziel))
    assert url("https:", "bee.example", "{landingPort:80,lanIp:'192.168.1.5'}") == "http://192.168.1.5/backup"
    assert url("https:", "bee.example", "{landingPort:8081,lanIp:'192.168.1.5'}") == "http://192.168.1.5:8081/backup"
    # http wie bisher, auch mit Namen; ohne bekannte Adresse ebenfalls
    assert url("http:", "beetown.local", "{landingPort:80,lanIp:'192.168.1.5'}") == "http://beetown.local/backup"
    assert url("http:", "192.168.1.5", "{landingPort:8081,lanIp:'192.168.1.5'}") == "http://192.168.1.5:8081/backup"
    assert url("https:", "bee.example", "{lanIp:''}") == "https://bee.example/backup"
