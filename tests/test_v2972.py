"""Etiketten auf dem iPhone als PDF ueber das Teilen-Menue (v2.9.72)."""
from test_v2965 import _js, braucht_node


def _teilen(navigator):
    return _js(["etikettenTeilen"], """const r=[]; globalThis.alert=t=>r.push(t.slice(0,16));
      globalThis.File=class{constructor(t,n,o){Object.assign(this,{t,n,typ:o.type})}};
      Object.defineProperty(globalThis,'navigator',{configurable:true,value:%s});
      let erg; try{erg=await etikettenTeilen(async()=>{r.push('geladen');return 'PDF'})}catch(e){erg='Fehler '+e.message}
      return [erg,r]""" % navigator)


@braucht_node
def test_teilen_menue():
    ok = "{canShare:()=>true,share:async d=>{r.push(d.files[0].n+' '+d.files[0].typ+' '+d.files[0].t[0]+' '+Object.keys(d))}}"
    assert _teilen(ok) == [True, ["geladen", "Etiketten.pdf application/pdf PDF files"]]
    fehler = "{canShare:()=>true,share:async()=>{throw Object.assign(new Error('x'),{name:'%s'})}}"
    assert _teilen(fehler % "AbortError") == [False, ["geladen"]]                         # Menue geschlossen: still
    assert _teilen(fehler % "NotAllowedError") == [False, ["geladen", "Das PDF ist jetz"]]
    assert _teilen(fehler % "DataError") == ["Fehler x", ["geladen"]]
    assert _teilen("{}") == [False, ["Etiketten druckt"]]                                 # ohne https
    assert _teilen("{canShare:()=>false}") == [False, ["geladen", "Dieses Gerät kan"]]
