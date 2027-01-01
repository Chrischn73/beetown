#!/usr/bin/env python3
"""
BeeTown – kleiner Server (nur Python-Standardbibliothek).
"""

import math, os, re, json, zlib, sqlite3, secrets, mimetypes, hashlib, hmac, html, time, http.client, http.cookies, gzip
import shutil, socket, statistics, sys, tempfile, threading, traceback, unicodedata, zipfile
import urllib.error, urllib.parse, urllib.request
from datetime import datetime, timezone, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE       = os.path.dirname(os.path.abspath(__file__))
HOST       = os.environ.get("IMKEREI_HOST", "0.0.0.0")
PORT       = int(os.environ.get("IMKEREI_PORT", "8080"))
DATA_DIR   = os.environ.get("IMKEREI_DATA",   os.path.join(BASE, "data"))
STATIC_DIR = os.environ.get("IMKEREI_STATIC", os.path.join(BASE, "static"))
PHOTO_DIR  = os.path.join(DATA_DIR, "photos")
LOGO_PATH  = os.path.join(DATA_DIR, "logo.jpg")
DB_PATH    = os.path.join(DATA_DIR, "app.db")

# Einfacher "FritzBox-Stil"-Zugangsschutz fuer die Web-Oberflaeche - EIN
# gemeinsames Passwort fuer alle, kein Benutzerkonto. Portiert aus der
# HonigBox-Galerie (siehe galerie_server.py dort) - dort zusaetzlich mit
# einer Foto-Archiv-Verschluesselung verknuepft, hier bewusst NUR das
# Browser-Passwort ohne Datenverlust-Konsequenz beim Zuruecksetzen (waere bei
# jahrelangen Stockkarten-Daten unangemessen, ergab bei der Fotobox aber
# Sinn als Schutz gegen einen missbrauchten Reset).
ZUGANG_PATH = os.path.join(DATA_DIR, ".zugang.json")
ZUGANG_COOKIE_NAME = "beetown_zugang"
ZUGANG_COOKIE_MAX_AGE = 10 * 365 * 86400  # ~10 Jahre - "nie wieder fragen"
ZUGANG_PBKDF2_ITERATIONEN = 200_000
ZUGANG_MINDESTLAENGE = 4
ZUGANG_DEAKTIVIERT = os.environ.get("IMKEREI_ZUGANG_AUS", "") == "1"
# Passwort vergessen? Ein Reset ist bewusst nur kurz nach einem Dienst-Neustart
# moeglich - die einzige Huerde gegen jemanden mit einem gestohlenen
# Session-Cookie, der sonst jederzeit per /zuruecksetzen ein neues Passwort
# setzen koennte. _ZUGANG_PROZESS_START wird beim Modul-Import gesetzt, also
# bei jedem Dienststart neu.
ZUGANG_RESET_FENSTER_SEKUNDEN = 10 * 60
_ZUGANG_PROZESS_START = time.time()


def zugang_eingerichtet():
    return os.path.isfile(ZUGANG_PATH)


def _lade_zugang():
    try:
        with open(ZUGANG_PATH) as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError):
        return None


def setze_zugang_passwort(passwort):
    """Setzt ein (neues) Passwort - fuer die Ersteinrichtung genauso wie fuer
    einen spaeteren Reset. Erzeugt dabei immer ein neues server_secret,
    wodurch alle bisher ausgestellten Anmelde-Cookies (auch in ANDEREN
    Browsern) automatisch ungueltig werden - ein Reset meldet also ueberall
    ab, nicht nur im aktuellen Browser."""
    passwort = str(passwort or "")
    if len(passwort) < ZUGANG_MINDESTLAENGE:
        raise ValueError(f"Passwort muss mindestens {ZUGANG_MINDESTLAENGE} Zeichen haben")
    salt = secrets.token_bytes(16)
    hash_ = hashlib.pbkdf2_hmac("sha256", passwort.encode(), salt, ZUGANG_PBKDF2_ITERATIONEN)
    daten = {"hash": hash_.hex(), "salt": salt.hex(), "server_secret": secrets.token_hex(32)}
    with open(ZUGANG_PATH, "w") as f:
        json.dump(daten, f)
    try:
        os.chmod(ZUGANG_PATH, 0o600)
    except OSError:
        pass
    return daten


def pruefe_zugang_passwort(passwort):
    """hmac.compare_digest statt == , damit die Vergleichsdauer selbst kein
    Seitenkanal ist, der Rueckschluesse auf einzelne richtige Zeichen erlaubt."""
    daten = _lade_zugang()
    if not daten:
        return False
    try:
        salt = bytes.fromhex(daten["salt"])
        erwartet = bytes.fromhex(daten["hash"])
    except (KeyError, ValueError, TypeError):
        return False
    hash_ = hashlib.pbkdf2_hmac("sha256", str(passwort or "").encode(), salt, ZUGANG_PBKDF2_ITERATIONEN)
    return hmac.compare_digest(hash_, erwartet)


def _zugang_cookie_sollwert():
    daten = _lade_zugang()
    if not daten:
        return None
    try:
        secret = bytes.fromhex(daten["server_secret"])
    except (KeyError, ValueError, TypeError):
        return None
    return hmac.new(secret, b"beetown-zugang-v1", hashlib.sha256).hexdigest()


def zugang_cookie_gueltig(cookie_header):
    sollwert = _zugang_cookie_sollwert()
    if not sollwert:
        return False
    try:
        cookies = http.cookies.SimpleCookie(cookie_header or "")
    except http.cookies.CookieError:
        return False
    morsel = cookies.get(ZUGANG_COOKIE_NAME)
    if not morsel:
        return False
    return hmac.compare_digest(morsel.value, sollwert)


# Login-Bremse (seit v2.9.61): nach LOGIN_MAX_FEHLVERSUCHE falschen Passwoertern
# in Folge ist /login fuer diese IP LOGIN_SPERRE_SEKUNDEN gesperrt. Vorher gab es
# nur 0,3 s Pause, die bei parallelen Anfragen (ThreadingHTTPServer) kaum bremste.
# Nur im Speicher: ein Dienst-Neustart hebt alle Sperren auf (Notausgang, falls
# man sich selbst ausgesperrt hat). Fehlversuche verfallen nach Ablauf der
# Sperrdauer ohne neuen Fehlversuch.
LOGIN_MAX_FEHLVERSUCHE = 5
LOGIN_SPERRE_SEKUNDEN = 15 * 60
_login_lock = threading.Lock()
_login_fehler = {}   # ip -> {"anzahl": int, "zuletzt": float, "gesperrt_bis": float}


def login_gesperrt_noch(ip):
    """Restliche Sperrzeit in Sekunden (0 = nicht gesperrt)."""
    with _login_lock:
        e = _login_fehler.get(ip)
        rest = (e["gesperrt_bis"] - time.time()) if e else 0
        return int(rest) + 1 if rest > 0 else 0


def login_fehlversuch(ip, grenze=LOGIN_MAX_FEHLVERSUCHE):
    """Zaehlt einen Fehlversuch. Liefert die Sperrzeit in Sekunden, falls die IP
    damit gesperrt wird, sonst 0."""
    jetzt = time.time()
    with _login_lock:
        for k in [k for k, e in _login_fehler.items()
                  if max(e["zuletzt"], e["gesperrt_bis"]) < jetzt - LOGIN_SPERRE_SEKUNDEN]:
            del _login_fehler[k]
        e = _login_fehler.setdefault(ip, {"anzahl": 0, "zuletzt": 0.0, "gesperrt_bis": 0.0})
        e["anzahl"] += 1; e["zuletzt"] = jetzt
        if e["anzahl"] >= grenze:
            e["anzahl"] = 0; e["gesperrt_bis"] = jetzt + LOGIN_SPERRE_SEKUNDEN
            print(f"Login-Bremse: {ip} nach {grenze} Fehlversuchen "
                  f"{LOGIN_SPERRE_SEKUNDEN // 60} Min. gesperrt", file=sys.stderr, flush=True)
            return LOGIN_SPERRE_SEKUNDEN
        return 0


def login_erfolg(ip):
    with _login_lock:
        _login_fehler.pop(ip, None)


def login_schluessel(ip, weitergeleitet):
    """[(Schluessel, Grenze)] fuer die Login-Bremse. Hinter einem Proxy (nginx, https)
    kommen alle Geraete von derselben IP, dann zaehlt das Geraet aus X-Forwarded-For.
    Den Kopf kann jeder faelschen, deshalb gilt je Absender zusaetzlich eine Gesamtgrenze."""
    geraet = (weitergeleitet or "").split(",")[-1].strip()[:45]
    if not geraet: return [(ip, LOGIN_MAX_FEHLVERSUCHE)]
    return [(f"{geraet!r} ueber {ip}", LOGIN_MAX_FEHLVERSUCHE), (f"alle ueber {ip}", LOGIN_MAX_FEHLVERSUCHE * 5)]


# Druckseiten fuer die iPhone-App (seit v2.9.70): Als App vom Startbildschirm ignoriert iOS
# window.print(), deshalb oeffnet app.js die Seite in Safari. Dort ist man nicht angemeldet,
# also genuegt der zufaellige Link. Nur im Speicher und nur wenige Minuten gueltig.
DRUCK_GUELTIG_SEKUNDEN = 5 * 60
DRUCK_MAX_BYTES = 5_000_000
DRUCK_MAX_SEITEN = 10
_druck_lock = threading.Lock()
_druckseiten = {}   # Schluessel -> (gueltig bis, HTML)


def druckseite_ablegen(html):
    jetzt = time.time()
    with _druck_lock:
        for k in [k for k, (bis, _) in _druckseiten.items() if bis < jetzt]: del _druckseiten[k]
        while len(_druckseiten) >= DRUCK_MAX_SEITEN: del _druckseiten[next(iter(_druckseiten))]
        schluessel = secrets.token_urlsafe(24)
        _druckseiten[schluessel] = (jetzt + DRUCK_GUELTIG_SEKUNDEN, html)
    return schluessel


def druckseite_holen(schluessel):
    with _druck_lock:
        bis, html = _druckseiten.get(schluessel, (0, None))
    return html if bis >= time.time() else None


def _sperr_text(sekunden):
    return (f"Zu viele Fehlversuche – Anmeldung von diesem Gerät für {max(1, -(-sekunden // 60))} "
            "Min. gesperrt. Ein Neustart des Dienstes hebt die Sperre sofort auf.")


# Automatische bzw. ohne Login ausloesbare Neustarts (Update ueber das
# Setup-Portal, naechtlicher Systemcheck, "Neu starten" im Portal)
# hinterlegen hier vorher eine Markierung ("imkerei.service", "alle" fuer
# install.sh-Laeufe oder "reboot"). Ein so ausgeloester Dienststart oeffnet
# das Reset-Fenster NICHT - sonst koennte jeder, der Port 8080 erreicht, das
# Auto-Update um 04:00 abpassen und ein neues Passwort setzen. Ein Neustart
# von Hand (systemctl restart, Strom) oeffnet es weiterhin.
AUTO_NEUSTART_DIR = os.environ.get("AUTO_NEUSTART_DIR", "/var/lib/beetown-auto-neustart")


def _automatisch_gestartet():
    def markiert(name):
        try: return os.path.getmtime(os.path.join(AUTO_NEUSTART_DIR, name))
        except OSError: return None
    for name in ("imkerei.service", "alle"):
        m = markiert(name)
        # 40 Min. Spielraum: ein install.sh-Lauf markiert am Anfang und
        # startet den Dienst erst spaeter neu.
        if m is not None and m >= _ZUGANG_PROZESS_START - 40 * 60:
            return True
    m = markiert("reboot")
    if m is not None:
        try:
            with open("/proc/uptime") as f:
                boot = time.time() - float(f.read().split()[0])
        except (OSError, ValueError, IndexError):
            return False
        if _ZUGANG_PROZESS_START - boot < ZUGANG_RESET_FENSTER_SEKUNDEN and m >= boot - 3600:
            return True
    return False


def zugang_reset_moeglich():
    return (zugang_eingerichtet() and (time.time() - _ZUGANG_PROZESS_START) < ZUGANG_RESET_FENSTER_SEKUNDEN
            and not _automatisch_gestartet())


def zugang_per_einstellung_deaktiviert():
    """Zusaetzlich zum env-Schalter IMKEREI_ZUGANG_AUS (fuer Tests/Dev) auch aus
    den App-Einstellungen abschaltbar (Einstellungen -> System) - wirkt sofort
    bei der naechsten Anfrage, kein Dienst-Neustart noetig."""
    try:
        con = db()
        row = con.execute("SELECT value FROM settings WHERE key='zugangDeaktiviert'").fetchone()
        con.close()
        return bool(row) and row["value"] == "true"
    except sqlite3.Error:
        return False


_ZUGANG_SEITE_TEMPLATE = """<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#1e1a14">
<meta name="color-scheme" content="light dark">
<script>try{var t=localStorage.getItem('imkerei-theme');if(t)document.documentElement.setAttribute('data-theme',t);}catch(e){}</script>
<title>BeeTown</title>
<link rel="stylesheet" href="/styles.css">
</head>
<body>
<div class="zugang-wrap">
  <div class="zugang-karte">
    <h1>\U0001F41D BeeTown</h1>
    <p class="muted">__INTRO__</p>
    __FEHLER__
    __FORMULAR__
  </div>
</div>
</body>
</html>
"""


def _zugang_seite(intro, formular_html, fehler=None):
    fehler_html = f'<p class="warnhinweis">{html.escape(fehler)}</p>' if fehler else ""
    return (_ZUGANG_SEITE_TEMPLATE
            .replace("__INTRO__", html.escape(intro))
            .replace("__FEHLER__", fehler_html)
            .replace("__FORMULAR__", formular_html))


def _seite_einrichten(fehler=None):
    formular = """<form method="POST" action="/einrichten" class="zugang-form">
      <input type="password" name="passwort" placeholder="Neues Passwort" minlength="4" required autofocus>
      <input type="password" name="passwort2" placeholder="Passwort wiederholen" minlength="4" required>
      <button type="submit" class="btn btn-primary">Passwort festlegen</button>
    </form>
    <p class="muted zugang-hinweis">Wird nur EINMAL abgefragt - danach merkt sich dieser Browser den
    Zugang dauerhaft. Lässt sich später in den Einstellungen (System) wieder abschalten.</p>"""
    return _zugang_seite(
        "Willkommen! Bitte lege ein Passwort für den Zugriff auf diese Seite fest.", formular, fehler)


def _seite_login(fehler=None):
    formular = """<form method="POST" action="/login" class="zugang-form">
      <input type="password" name="passwort" placeholder="Passwort" required autofocus>
      <button type="submit" class="btn btn-primary">Anmelden</button>
    </form>"""
    if zugang_reset_moeglich():
        formular += ('<p class="muted zugang-hinweis">Passwort vergessen? '
                     '<a href="/zuruecksetzen">Jetzt zurücksetzen</a>.</p>')
    else:
        formular += ('<p class="muted zugang-hinweis">Passwort vergessen? Server bzw. Dienst '
                     'von Hand neu starten - direkt danach erscheint hier für 10 Minuten ein Link zum '
                     'Zurücksetzen. Nach automatischen Updates und Neustarts erscheint er bewusst nicht.</p>')
    return _zugang_seite("Bitte Passwort eingeben.", formular, fehler)


def _seite_zuruecksetzen(fehler=None):
    formular = """<form method="POST" action="/zuruecksetzen" class="zugang-form">
      <input type="password" name="passwort" placeholder="Neues Passwort" minlength="4" required autofocus>
      <input type="password" name="passwort2" placeholder="Passwort wiederholen" minlength="4" required>
      <button type="submit" class="btn btn-primary">Passwort zurücksetzen</button>
    </form>
    <p class="muted zugang-hinweis"><a href="/login">Abbrechen</a></p>"""
    return _zugang_seite(
        "Neues Passwort festlegen - deine gespeicherten Daten (Stockkarten, Verkäufe usw.) bleiben "
        "dabei unangetastet.", formular, fehler)
# Wird von setup/install.sh angelegt - sowohl auf einem Raspberry Pi als
# auch auf einem generischen Linux-Server (beide bekommen das Setup-Portal
# seit der Linux-Server-Unterstuetzung gleichermassen). Dient als
# Erkennungsmerkmal fuer /api/platform, ob es ueberhaupt eine Setup-Seite
# gibt, auf die verwiesen werden kann (Backup/Update) - NICHT ob es
# speziell ein Raspberry Pi ist, dafuer siehe _is_raspberry_pi(). Seit dem
# Umbau auf das App-uebergreifende, gemeinsame Portal (auch fuer HonigBox
# nutzbar) liegt das unter /opt/setup-portal (vorher: /opt/imkerei-wifi-setup).
PI_MARKER_DIR = "/opt/setup-portal"


def _is_raspberry_pi():
    """Echte Hardware-Erkennung (wie in setup_portal.py) - im
    Unterschied zu PI_MARKER_DIR (der nur "Setup-Portal installiert"
    bedeutet, auch auf einem Linux-Server). Fuer Pi-spezifische Dinge wie
    die USB-Backup-Warnung (SD-Karten-Ausfallrisiko betrifft nur den Pi)."""
    try:
        with open("/proc/device-tree/model") as f:
            return "raspberry pi" in f.read().lower()
    except Exception:
        return False
# Wird vom taeglichen Update-Check-Timer geschrieben - hier nur best-effort
# mitgelesen, um im Frontend einen kleinen Hinweis anzuzeigen, ohne selbst
# GitHub kontaktieren zu muessen. Liegt seit dem Portal-Umbau in einem
# App-eigenen Unterordner (state/<app-id>/), da das Portal jetzt mehrere
# Apps (z. B. auch HonigBox) gleichzeitig verwalten kann.
UPDATE_CHECK_STATE_PATH = os.path.join(PI_MARKER_DIR, "state", "imkerei", "update_check.json")
# Vom root-Skript setup/imkerei-systemneustart.py geschrieben (siehe /api/systemupdate).
SYSTEMUPDATE_STATUS_PATH = os.path.join(DATA_DIR, ".systemupdate-status.json")
# Gleicher Pfad wie BACKUP_DIR im Setup-Portal (setup_portal.py) - der
# taegliche Backup-Timer legt dort Archive ab, ohne ueber /api/backup zu
# laufen. Wird hier nur mitgelesen, um "gibt es ein aktuelles Backup?" auch
# fuer die naechtlichen Pi-Backups zu erkennen (nicht nur JSON-Exports).
BACKUP_DIR = "/opt/backup"
BACKUP_GEPRUEFT = ".imkerei-geprueft"   # schreibt setup/imkerei-backup.sh
BACKUP_NAME_RE = re.compile(r"^imkerei-backup-[0-9-]+\.tar\.gz$")
BACKUP_GRACE_DAYS = 3
USB_MOUNT = "/mnt/backup-usb"
# install.sh legt diese Datei nur an, wenn Port 80 beim Einrichten schon
# belegt war und das Setup-Portal stattdessen auf einem Ausweich-Port laeuft
# (siehe setup-portal.service). Wird hier mitgelesen, damit das Frontend
# Links zur Setup-/Backup-Seite mit dem richtigen Port bauen kann - ohne
# Port 80 fest anzunehmen, laeuft dort sonst ins Leere.
LANDING_PORT_ENV_PATH = "/etc/default/setup-portal"


def landing_port():
    try:
        with open(LANDING_PORT_ENV_PATH) as f:
            content = f.read()
        m = re.search(r"^SETUP_PORTAL_LANDING_PORT=(\d+)", content, re.MULTILINE)
        if m:
            return int(m.group(1))
    except Exception:
        pass
    return 80

os.makedirs(PHOTO_DIR, exist_ok=True)
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,40}$")
BACKUP_FOTO_RE = re.compile(r"^photos/[A-Za-z0-9_-]{1,40}\.jpg$")
BACKUP_MESSWERTE = "waagen/messwerte.jsonl.gz"   # je Zeile [scaleId, ts, ...] wie MESSWERT_SPALTEN
RESTORE_MAX_BYTES = 4 * 1024**3
UPLOAD_MAX_BYTES = 25 * 1024**2   # einzelnes Foto bzw. Logo
ABLEHNEN_LESEN_MAX = 200 * 1024**2  # so viel eines abgelehnten Uploads wird hoechstens verworfen
FORM_MAX_BYTES = 16 * 1024        # Login-/Passwort-Formulare (ohne Anmeldung erreichbar)
# Einmalige Startbelegung fuer honey_products (Name, Preis in Euro, Gewicht in Gramm, Button-Farbe) -
# entspricht den in der bisher genutzten Excel-Liste tatsaechlich verwendeten Sorten/Groessen.
DEFAULT_HONEY_PRODUCTS = [
    ("Raps 500g", 9.0, 500, "#ffffff"),
    ("Raps 250g", 6.0, 250, "#ffffff"),
    ("Frühtracht 500g", 9.0, 500, "#ffd43b"),
    ("Frühtracht 250g", 6.0, 250, "#ffd43b"),
    ("Sommertracht 500g", 9.0, 500, "#e8590c"),
    ("Sommertracht 250g", 6.0, 250, "#e8590c"),
    ("Sommertracht flüssig 500g", 9.0, 500, "#8b0000"),
    ("Sommertracht flüssig 250g", 6.0, 250, "#8b0000"),
]
# Feste sortOrder-Zuordnung fuer die Standard-Produkte (Raps, Fruehtracht, Sommertracht,
# Sommertracht fluessig - in dieser Reihenfolge) - wird bei jedem Start erneut angewendet,
# damit sie auch bei bereits existierenden Installationen (vor dieser Reihenfolge angelegt)
# korrigiert wird. Neu angelegte eigene Produkte bekommen ueber maxSort+1 weiterhin einen
# hoeheren Wert und landen damit automatisch darunter.
HONEY_PRODUCT_SORTORDER_BY_NAME = {name: i for i, (name, *_rest) in enumerate(DEFAULT_HONEY_PRODUCTS)}
# Nach Namens-Praefix, um Farben auch bei bereits vorhandenen (aelteren) Produkten
# nachtraeglich zu setzen (siehe Migration/Backfill in init_db()) - Reihenfolge wichtig:
# "Sommertracht fluessig" muss VOR dem allgemeineren "Sommertracht" stehen, sonst
# wuerde die generischere Regel zuerst zuschlagen (beide Namen teilen das Praefix).
HONEY_PRODUCT_COLOR_BY_PREFIX = [
    ("Frühtracht", "#ffd43b"),
    ("Sommertracht flüssig", "#8b0000"),
    ("Sommertracht", "#e8590c"),
    ("Raps", "#ffffff"),
]
# Diese Standard-Sorten gelten als "honig" (kind), alles andere per Default als
# "sonstige" - siehe Backfill in init_db().
HONEY_PRODUCT_HONIG_NAMES = set(name for name, *_rest in DEFAULT_HONEY_PRODUCTS)

def now_iso(): return datetime.now(timezone.utc).isoformat()
def heute(): return datetime.now().strftime("%Y-%m-%d")   # Ortszeit, wie todayInput() in app.js
def new_id():  return secrets.token_hex(8)

def last_backup_at(con):
    """Zeitpunkt des juengsten bekannten Backups (JSON-Export ueber die App
    ODER - falls Pi-Installation - das juengste automatische Archiv unter
    BACKUP_DIR), oder None falls keins bekannt ist."""
    latest=None
    row=con.execute("SELECT value FROM settings WHERE key='_lastBackupAt'").fetchone()
    if row and row["value"]:
        try: latest=datetime.fromisoformat(row["value"])
        except Exception: pass
    if os.path.isdir(PI_MARKER_DIR):
        try:
            for name in os.listdir(BACKUP_DIR):
                if not BACKUP_NAME_RE.match(name): continue
                mtime=datetime.fromtimestamp(os.path.getmtime(os.path.join(BACKUP_DIR,name)),tz=timezone.utc)
                if latest is None or mtime>latest: latest=mtime
        except Exception: pass
    return latest

def backup_geprueft_at():
    """Letzter Nachtlauf, der das Backup uebersprungen hat, weil sich nichts geaendert
    hatte: Das neueste Archiv ist dann so gut wie ein Backup von diesem Zeitpunkt."""
    try:
        if not any(BACKUP_NAME_RE.match(n) for n in os.listdir(BACKUP_DIR)): return None
        return datetime.fromtimestamp(os.path.getmtime(os.path.join(BACKUP_DIR,BACKUP_GEPRUEFT)),tz=timezone.utc)
    except OSError: return None

def has_recent_backup(con):
    dt=last_backup_at(con)
    if dt is None: return False
    if dt.tzinfo is None: dt=dt.replace(tzinfo=timezone.utc)
    dt=max(dt, backup_geprueft_at() or dt)
    return (datetime.now(timezone.utc)-dt)<=timedelta(days=BACKUP_GRACE_DAYS)
class _Verbindung(sqlite3.Connection):
    """Datenbankverbindung, die zu loeschende Foto-Dateien erst NACH einem
    erfolgreichen commit() entfernt (seit v2.9.60). Vorher wurden die Dateien
    vor dem commit geloescht - scheiterte das Speichern danach, war das Foto
    weg, der Eintrag zeigte aber noch darauf."""
    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.dateien_nach_commit = []

    def commit(self):
        super().commit()
        weg, self.dateien_nach_commit = self.dateien_nach_commit, []
        for pfad in weg:
            try: os.remove(pfad)
            except FileNotFoundError: pass

    def rollback(self):
        self.dateien_nach_commit = []
        super().rollback()


def db():
    con = sqlite3.connect(DB_PATH, factory=_Verbindung)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    con.execute("PRAGMA journal_mode = WAL")
    con.execute("PRAGMA synchronous = NORMAL")
    return con
def column_exists(con, table, col):
    return any(r[1]==col for r in con.execute(f"PRAGMA table_info({table})").fetchall())

# ---------------------------------------------------------------------------
# Spalten-Definition: EINE Stelle pro Spalte (seit v2.9.59). Daraus entstehen
# CREATE TABLE, die Migration (fehlende Spalten per ALTER TABLE), Neuanlage
# (POST), Speichern (PUT) und Wiederherstellen (Restore). Vorher stand jede
# Spalte an bis zu fuenf Stellen - eine vergessene Stelle im Restore haette
# Daten beim Zurueckspielen eines Backups still verschwinden lassen.
#
# Neue Spalte = eine Zeile hier. Sonderfaelle (Zeitstempel, Standardwerte aus
# Einstellungen, Foto-Aufraeumen) stehen in den POST/PUT/Restore-Hooks unten.
# ---------------------------------------------------------------------------
class Sp:
    """Eine Spalte.
    art:     text | int | float | bool | json  (Umwandlung des Werts aus dem JSON-Body)
    std:     Wert, wenn die Spalte im Body/Backup fehlt
    streng:  bei POST/PUT kein "or 0" - leerer Wert gibt 400 (Restore bleibt nachsichtig)
    alt:     Altspalte - nur noch in der Tabelle, nie aus Body/Backup gesetzt
    nur_wenn_gesendet: PUT aendert die Spalte nur, wenn sie im Body steht"""
    __slots__ = ("name", "typ", "sql_default", "art", "std", "streng", "alt", "nur_wenn_gesendet")

    def __init__(self, name, typ="TEXT", sql_default=None, art="text", std="",
                 streng=False, alt=False, nur_wenn_gesendet=False):
        self.name, self.typ, self.sql_default, self.art, self.std = name, typ, sql_default, art, std
        self.streng, self.alt, self.nur_wenn_gesendet = streng, alt, nur_wenn_gesendet


def _int(name, default=0, **kw):
    return Sp(name, "INTEGER", None if default is None else str(default), "int", 0, **kw)

def _json(name, std, sql_default=None, **kw):
    return Sp(name, "TEXT", sql_default, "json", std, **kw)


SCHEMA = {
    "apiaries": [Sp("id"), Sp("name"), Sp("location"), Sp("notes"), Sp("createdAt")],
    "colonies": [
        Sp("id"), Sp("apiaryId"), Sp("name"), Sp("queenYear"), Sp("queenNr"), Sp("queenGen"),
        Sp("status", std="ok"), Sp("source"), Sp("notes"), Sp("scaleId"),
        _int("sortOrder"), Sp("createdAt"), _int("archived"), Sp("archivedAt", std=None),
        Sp("demareeStage"), Sp("demareedAt"), Sp("demareeEndedAt"),
        _int("requeueFlag"), Sp("requeueReasons", std="[]"), Sp("requeueNote"), _int("breedFlag"),
        Sp("honigRaeume", std="[]"), Sp("umlarvDate"), Sp("weiselprobeDate"), Sp("kaefigungDate"),
        Sp("koeniginFreiDate"), Sp("currentWeight"), Sp("currentWeightDate"), Sp("zielGewicht"),
        Sp("oxalBlockStage"), Sp("oxalBlockStartAt"), Sp("oxalBlockLastAt"),
        Sp("leerGewicht"),  # von Hand: Beute samt Waben und Bienen ohne Futter, geht vor dem Setup (seit v2.9.90)
        Sp("setupId"),      # Standardsetup aus hive_setups (seit v3.0.01)
        Sp("beuteTeile"),   # nur bei Abweichung vom Setup: JSON-Text [{"teilId","anzahl"}]
        Sp("gewichtKorrekturen"),  # JSON-Text [{"kg","grund","datum"}], zaehlt zum Leergewicht
    ],
    # Gewichte der Beutenteile und daraus zusammengestellte Standardbeuten (seit v3.0.01).
    # kg leer = noch nicht gewogen; dann gibt es kein Leergewicht statt eines falschen
    "hive_parts": [Sp("id"), Sp("gruppe"), Sp("name"), Sp("kg"), _int("sortOrder"), Sp("createdAt")],
    "hive_setups": [Sp("id"), Sp("name"), Sp("teile", std="[]"),
                    Sp("hrTeile", std="[]"),  # je Honigraum des Volks einmal dazu
                    Sp("createdAt")],
    "entries": [
        Sp("id"), Sp("colonyId"), Sp("date"), Sp("type"), Sp("notes"),
        Sp("photoIds", alt=True),  # vor "photos"; init_db() und entry_photos() werten sie noch aus
        _json("obs", []), _json("photos", []), _json("obs_extra", {}),
        Sp("temper"), Sp("strength"), Sp("food"), Sp("demareeAction"), Sp("entryHrNr"),
        Sp("oxalBlockAction"), Sp("varroaCount"), _int("varroaAnts"), Sp("createdAt"),
    ],
    "scales": [Sp("id"), Sp("name"), Sp("url"), Sp("notes"), Sp("createdAt"),
               Sp("deletedAt"),   # entfernte Waage: bleibt wegen ihrer Messwerte stehen (seit v2.9.88)
               Sp("typ", "TEXT", "'beelogger'", std="beelogger")],  # siehe WAAGENTYPEN (seit v2.9.89)
    # Wann welche Waage unter welchem Volk stand. Volk, Standort und Koenigin stehen als Text
    # dabei: So stimmt das Archiv auch, wenn es das Volk laengst nicht mehr gibt (seit v2.9.88)
    "scale_periods": [Sp("id"), Sp("scaleId"), Sp("colonyId"), Sp("colonyName"), Sp("apiaryId"), Sp("apiaryName"),
                      Sp("queenYear"), Sp("queenNr"), _int("fromTs"), _int("toTs"), Sp("createdAt")],  # toTs 0 = laeuft
    # Eingriffe geloeschter Voelker, damit man Gewichtsspruenge spaeter noch versteht (seit v2.9.88)
    "scale_events": [Sp("id"), Sp("colonyId"), Sp("date"), Sp("text"), Sp("createdAt")],
    # Geloeschte Zeitraeume [fromTs, toTs): Der Abruf holt diese Messwerte nicht wieder (seit v3.0.04)
    "scale_locks": [Sp("id"), Sp("scaleId"), _int("fromTs"), _int("toTs"), _int("anzahl"), Sp("createdAt")],
    "trachten": [Sp("id"), Sp("name"), Sp("createdAt")],
    "reminders": [
        Sp("id"), Sp("text"), Sp("apiaryId"), Sp("apiaryName"), Sp("createdAt"), Sp("dueDate"),
        _int("remindDaysBefore"), Sp("repeatMode", sql_default="'none'", std="none"),
        _json("repeatWeekdays", [], "'[]'"), _int("repeatIntervalWeeks"), _int("repeatMonthDay"),
        _json("autoRefs", [], "'[]'", nur_wenn_gesendet=True),
    ],
    "honey_harvests": [
        Sp("id"), _int("year", None, streng=True), Sp("tracht"),
        Sp("menge", "REAL", None, "float", 0, streng=True), Sp("notizen"),
        Sp("apiaryId"), Sp("apiaryName"), _int("anzahlVoelker"), Sp("createdAt"),
    ],
    "sirup_calc": [Sp("id"), Sp("date"), Sp("ratio"), Sp("mode"), Sp("inputValue"), Sp("sugar"),
                   Sp("water"), Sp("result"), Sp("createdAt")],
    "honey_stir_batches": [
        Sp("id"), Sp("honeyType"), Sp("amountKg"), Sp("seedDate"), Sp("seedTemp"), Sp("seedAmountG"),
        Sp("seedHoneyType"), Sp("status", sql_default="'active'", std="active"), Sp("conclusion"),
        Sp("createdAt"),
    ],
    "honey_stir_entries": [Sp("id"), Sp("batchId"), Sp("date"), Sp("temp"), Sp("appearance"),
                           _json("photos", []), Sp("notes"), Sp("createdAt")],
    "honey_products": [
        Sp("id"), Sp("name"), Sp("price", "REAL", "0", "float", 0), _int("sizeGrams"),
        Sp("active", "INTEGER", "1", "bool", True), _int("sortOrder"),
        Sp("color", sql_default="''"), Sp("kind", sql_default="'sonstige'", std="sonstige"),
        _int("giftSetVarieties"), _json("giftSetProductIds", [], "'[]'"), Sp("createdAt"),
    ],
    "honey_sales": [Sp("id"), Sp("date"), Sp("category"), Sp("buyerName"), _json("items", []),
                    Sp("total", "REAL", "0", "float", 0), Sp("notes"), Sp("createdAt"), Sp("updatedAt")],
    "honey_costs": [Sp("id"), Sp("date"), Sp("description"), Sp("supplier"),
                    Sp("amount", "REAL", "0", "float", 0), Sp("notes"), Sp("createdAt"), Sp("updatedAt")],
    # Abfuellung (seit v2.9.67): ein Los = ein Eimer-Aufkleber, dazu jedes gefuellte Glas
    "honey_lots": [
        Sp("id"), Sp("lot"), Sp("honeyType"), Sp("date"), Sp("amountKg", "REAL", "0", "float", 0),
        _int("buckets", 1), Sp("notes"), Sp("status", sql_default="'active'", std="active"), Sp("createdAt"),
        Sp("fillDay"),  # Tag (JJJJ-MM-TT), an dem der Abfueller den Eimer anbietet (seit v2.9.68)
        Sp("waterPct", "REAL", "0", "float", 0),  # Wassergehalt in %, 0 = nicht gemessen (seit v2.9.77)
        Sp("melitherm", "INTEGER", "0", "bool", False), Sp("warmed", "INTEGER", "0", "bool", False),
        Sp("warmTempC", "REAL", "0", "float", 0), Sp("warmMethod"),  # beide nur v2.9.77, seitdem warming
        Sp("warming"),  # Erwaermung je Methode als JSON-Text, baut und liest nur app.js (seit v2.9.78)
        Sp("place"),  # Ort wie auf dem Etikett, setzt auch der Etikettendruck (seit v2.9.79)
        Sp("mhd"),  # MHD der gedruckten Etiketten als JSON-Text, baut und liest nur app.js (seit v2.9.82)
        Sp("cleaning"),  # Reinigung je Abfuelltag als JSON-Text, baut und liest nur app.js (seit v2.9.70)
    ],
    "honey_fillings": [
        Sp("id"), Sp("lot"), Sp("honeyType"), Sp("date"), _int("nr"), _int("targetG"), _int("weightG"),
        Sp("glass"), _int("durationS"), Sp("notes"), Sp("createdAt"),
    ],
    # Futtermengen geloeschter Voelker je Jahr und Futterart, damit die Jahresmenge stimmt (seit v2.9.86)
    "feeding_deleted": [Sp("id"), _int("year"), Sp("fuetterType"), Sp("liter", "REAL", "0", "float", 0), Sp("createdAt")],
}
# Schreibt nur der Server selbst, kein POST/PUT von aussen
NUR_SERVER = {"feeding_deleted", "scale_periods", "scale_events", "scale_locks"}

# Spalten, die PUT nie anfasst (zusaetzlich zu id und Altspalten)
PUT_OHNE = {
    "scales": {"deletedAt", "createdAt"},
    "colonies": {"archived", "archivedAt", "sortOrder", "createdAt"},  # eigene Endpunkte
    "entries": {"colonyId", "createdAt"},                              # Formular schickt colonyId nicht
    "honey_stir_entries": {"batchId", "createdAt"},
}
PUT_OHNE_STANDARD = {"createdAt"}
# Aenderungen hier koennen bedeuten, dass eine Waage jetzt unter einem anderen Volk steht
WAAGEN_BEZUG = {"colonies", "apiaries", "scales"}
# Tabellen, bei denen PUT nur mitgeschickte Felder aendert (sonst: fehlend = Standardwert)
PUT_TEILWEISE = {"hive_parts", "hive_setups", "colonies", "entries", "honey_stir_entries", "honey_lots", "honey_fillings"}
# Tabellen ohne PUT-Endpunkt
PUT_GESPERRT = {"sirup_calc"}
# Neuanlage nur, wenn es den Datensatz gibt, zu dem sie gehoert - sonst meldet die App
# "gespeichert", und der Eintrag ist nirgends zu sehen (Volk auf dem zweiten Handy geloescht).
GEHOERT_ZU = {"entries": ("colonyId", "colonies", "Das Volk"),
              "colonies": ("apiaryId", "apiaries", "Der Standort"),
              "honey_stir_entries": ("batchId", "honey_stir_batches", "Die Charge")}
NICHT_GEFUNDEN = "Nicht gespeichert: Der Datensatz existiert nicht mehr (inzwischen gelöscht?)"
# Bei diesen Tabellen setzt der Server createdAt bei der Neuanlage selbst
POST_CREATED_JETZT = {"scales", "trachten", "honey_harvests", "honey_stir_batches",
                      "honey_stir_entries", "honey_products", "honey_sales", "honey_costs",
                      "honey_lots", "honey_fillings", "hive_parts", "hive_setups"}


# ---------------------------------------------------------------------------
# ---------- Etiketten fuer Honigglaeser (PDF, seit v2.9.69) ----------
# Bogen mit 5 x 27 Etiketten, Raster 38 x 10 mm, nach Christians LibreOffice-Vorlagen
# (linux-etikettenvorlage_032x010-*.odt). PDF statt HTML, weil Browser beim Drucken Raender
# und Massstab aendern. Liberation Sans ist eingebettet (seit v2.9.76): Nur mit fester Schrift
# stimmt der Nachweis der x-Hoehe (LMIV Art. 13), sonst nimmt jeder Drucker seine eigene.
ETIKETT_SPALTEN, ETIKETT_REIHEN = 5, 27
ETIKETT_MITTE_MM, ETIKETT_OBEN_MM = 29.76, 18.43   # Mitte der ersten Spalte, Grundlinie der ersten Zeile
ETIKETT_BREIT_MM, ETIKETT_HOCH_MM = 38.0, 10.0     # Abstand von Etikett zu Etikett
ETIKETT_ZEILE_MM, ETIKETT_TEXT_MM = 2.84, 31.0     # Zeilenabstand, groesste Textbreite (Etikett: 32 mm)
ETIKETT_PT, ETIKETT_PT_MAX = 6.5, 8.0              # kleiner als 6,5 pt unterschreitet 1,2 mm x-Hoehe
ETIKETT_VERSATZ_MAX_MM = 5
ETIKETT_SCHRIFT = os.path.join(STATIC_DIR, "schrift", "LiberationSans-Regular.ttf")
ETIKETT_X_HOEHE = 1082/2048                        # Liberation Sans 2.1.5: sxHeight / unitsPerEm
# Zeichenbreiten Helvetica = Liberation Sans in 1/1000 der Schriftgroesse, cp1252 ab Zeichen 32
HELVETICA_BREITEN = (
    278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,
    584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,
    667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,
    278,556,500,722,500,500,500,334,260,334,584,750,556,0,222,556,333,1000,556,556,333,1000,667,333,1000,0,611,0,
    0,222,222,333,333,350,556,1000,333,1000,500,333,944,0,500,667,278,333,556,556,556,556,260,556,333,737,370,556,
    584,0,737,552,400,549,333,333,333,576,537,333,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,
    667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,
    556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,549,611,556,556,556,556,500,556,500,
)

def etikett_groesse(text, pt):
    """(Text als cp1252, Breite bei 1 pt in pt, Schriftgroesse). Zu lange Zeilen werden kleiner."""
    if not ETIKETT_PT<=pt<=ETIKETT_PT_MAX:   # lehnt auch NaN ab
        raise ValueError(f"Schriftgröße nur von {ETIKETT_PT} bis {ETIKETT_PT_MAX} pt")
    try: roh=text.encode("cp1252")
    except UnicodeEncodeError: raise ValueError(f"„{text}“ enthält Zeichen, die sich nicht drucken lassen")
    if any(b<32 for b in roh): raise ValueError("Steuerzeichen sind nicht erlaubt")
    breite=sum(HELVETICA_BREITEN[b-32] for b in roh)/1000
    return roh,breite,round(min(pt, ETIKETT_TEXT_MM*72/25.4/breite) if breite else pt,2)

def etiketten_pdf(zeilen, rechts=0.0, runter=0.0, schrift_pt=ETIKETT_PT):
    """Ein A4-Bogen, auf jedem Etikett dieselben Zeilen, mittig. Zu lange Zeilen werden kleiner.
    rechts/runter verschieben alles um so viele mm (Ausgleich fuer den Drucker), negativ = links/hoch."""
    if not all(abs(v)<=ETIKETT_VERSATZ_MAX_MM for v in (rechts,runter)):   # lehnt auch NaN ab
        raise ValueError(f"Verschieben geht nur bis {ETIKETT_VERSATZ_MAX_MM} mm")
    pt=72/25.4
    inhalt=["BT"]
    for n,text in enumerate(zeilen):
        roh,breite,groesse=etikett_groesse(text,schrift_pt)
        inhalt.append(f"/F1 {groesse:.2f} Tf")
        for reihe in range(ETIKETT_REIHEN):
            y=(297-ETIKETT_OBEN_MM-runter-reihe*ETIKETT_HOCH_MM-n*ETIKETT_ZEILE_MM)*pt
            for spalte in range(ETIKETT_SPALTEN):
                x=(ETIKETT_MITTE_MM+rechts+spalte*ETIKETT_BREIT_MM)*pt-breite*groesse/2
                inhalt.append(f"1 0 0 1 {x:.2f} {y:.2f} Tm <{roh.hex()}> Tj")
    inhalt.append("ET")
    strom="\n".join(inhalt).encode()
    with open(ETIKETT_SCHRIFT,"rb") as f: ttf=f.read()
    gepackt=zlib.compress(ttf)
    objekte=[
        b"<</Type/Catalog/Pages 2 0 R/ViewerPreferences<</PrintScaling/None>>>>",
        b"<</Type/Pages/Kids[3 0 R]/Count 1>>",
        b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 595.28 841.89]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>",
        b"<</Type/Font/Subtype/TrueType/BaseFont/LiberationSans/Encoding/WinAnsiEncoding/FirstChar 32/LastChar 255"
        b"/Widths[%s]/FontDescriptor 6 0 R>>" % " ".join(map(str,HELVETICA_BREITEN)).encode(),
        b"<</Length %d>>\nstream\n%s\nendstream" % (len(strom),strom),
        b"<</Type/FontDescriptor/FontName/LiberationSans/Flags 32/FontBBox[-544 -303 1302 980]/ItalicAngle 0"
        b"/Ascent 905/Descent -212/CapHeight 688/XHeight 528/StemV 80/FontFile2 7 0 R>>",
        b"<</Length %d/Length1 %d/Filter/FlateDecode>>\nstream\n%s\nendstream" % (len(gepackt),len(ttf),gepackt)]
    pdf=b"%PDF-1.4\n"; stellen=[]
    for nr,o in enumerate(objekte,1):
        stellen.append(len(pdf)); pdf+=b"%d 0 obj\n%s\nendobj\n" % (nr,o)
    xref=len(pdf)
    pdf+=b"xref\n0 8\n0000000000 65535 f \n"+b"".join(b"%010d 00000 n \n" % s for s in stellen)
    return pdf+b"trailer\n<</Size 8/Root 1 0 R>>\nstartxref\n%d\n%%EOF\n" % xref

# Honigabfueller (HaniMandl, seit v2.9.67). Er meldet sich nicht mit dem
# Zugangs-Passwort an, sondern mit einem eigenen Schluessel im Header
# X-Abfueller-Key. Damit kann er nur die offenen Eimer lesen und gefuellte
# Glaeser melden. Gespeichert ist nur der Hash (Einstellung abfuellerKey).
# ---------------------------------------------------------------------------
ABFUELLER_MAX_BYTES = 4096
ABFUELLER_MAX_LOSE = 20                 # so viele Eimer merkt sich das Geraet
LOS_MAX_BYTES, SORTE_MAX_BYTES = 23, 31  # Feldgroessen im Geraet
# Dieselben Zeichen laesst das Geraet zu (text_saeubern in protokoll.h). Was es
# veraendern wuerde, kaeme als anderes Los zurueck.
LOS_TEXT_RE = re.compile(r"^[0-9A-Za-z\u00c0-\u00ff][0-9A-Za-z\u00c0-\u00ff .\-_/()+,:]*$")
_abfueller_zuletzt = {"zeit": "", "version": ""}
_abfueller_lock = threading.Lock()


def los_text(wert, max_bytes, was):
    text = unicodedata.normalize("NFC", str(wert or "")).strip()
    if text and not LOS_TEXT_RE.match(text):
        raise ValueError(f"{was}: nur Buchstaben, Ziffern und . - _ / ( ) + , : erlaubt")
    if len(text.encode()) > max_bytes:
        raise ValueError(f"{was} ist zu lang (höchstens {max_bytes} Zeichen, Umlaute zählen doppelt)")
    return text


def abfueller_schluessel_ok(con, schluessel):
    row = con.execute("SELECT value FROM settings WHERE key='abfuellerKey'").fetchone()
    if not row or not row["value"] or not schluessel: return False
    return hmac.compare_digest(hashlib.sha256(schluessel.encode()).hexdigest(), row["value"])


def eigene_adresse():
    """IP dieses Rechners im Heimnetz. Der Abfueller kann weder .local-Namen noch https."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1", 9))   # sendet nichts, waehlt nur die ausgehende Schnittstelle
            return s.getsockname()[0]
    except OSError:
        return ""


def _ganzzahl(v):
    try: return int(v)
    except (TypeError, ValueError, OverflowError): return 0


def _umwandeln(sp, v, streng):
    if sp.art == "text": return v
    if sp.art == "json": return json.dumps(sp.std if v is None else v)  # null -> [] bzw. {}
    if sp.art == "bool": return 1 if v else 0
    if sp.art == "int":  return int(v) if streng else int(v or 0)
    if sp.art == "float": return float(v) if streng else float(v or 0)
    raise ValueError(sp.art)


def _spalten(tabelle, ohne=()):
    return [sp for sp in SCHEMA[tabelle] if sp.name != "id" and not sp.alt and sp.name not in ohne]


def werte_aus_body(tabelle, body, modus):
    """modus: "post" | "put" | "restore". Liefert {spalte: umgewandelter Wert}."""
    if modus == "put":
        ohne = PUT_OHNE.get(tabelle, PUT_OHNE_STANDARD)
        teilweise = tabelle in PUT_TEILWEISE
    else:
        ohne, teilweise = (), False
    werte = {}
    for sp in _spalten(tabelle, ohne):
        if (teilweise or (modus == "put" and sp.nur_wenn_gesendet)) and sp.name not in body:
            continue
        werte[sp.name] = _umwandeln(sp, body.get(sp.name, sp.std), sp.streng and modus != "restore")
    return werte


def zeile_einfuegen(con, tabelle, werte):
    namen = list(werte)
    con.execute(f"INSERT INTO {tabelle}({','.join(namen)}) VALUES({','.join('?' * len(namen))})",
                [werte[n] for n in namen])


def zeile_aendern(con, tabelle, rid, werte):
    if not werte: return
    namen = list(werte)
    con.execute(f"UPDATE {tabelle} SET {','.join(n + '=?' for n in namen)} WHERE id=?",
                [werte[n] for n in namen] + [rid])


def _spalten_sql(sp):
    if sp.name == "id": return "id TEXT PRIMARY KEY"
    return f"{sp.name} {sp.typ}" + (f" DEFAULT {sp.sql_default}" if sp.sql_default is not None else "")


def produkt_standards(name, fehlt):
    """Farbe/Art/Sortierung fuer ein Standard-Produkt, soweit in `fehlt` genannt.
    Nur fuer Bestaende aus der Zeit vor der jeweiligen Spalte (Migration, altes
    Backup) - bis v2.9.62 lief das bei JEDEM Start und machte eigene
    Aenderungen (Farbe geleert, Art, Reihenfolge) wieder rueckgaengig."""
    werte = {}
    if "color" in fehlt:
        farbe = next((f for praefix, f in HONEY_PRODUCT_COLOR_BY_PREFIX
                      if (name or "").lower().startswith(praefix.lower())), None)
        if farbe: werte["color"] = farbe
    if "sortOrder" in fehlt and name in HONEY_PRODUCT_SORTORDER_BY_NAME:
        werte["sortOrder"] = HONEY_PRODUCT_SORTORDER_BY_NAME[name]
    if "kind" in fehlt and name in HONEY_PRODUCT_HONIG_NAMES:
        werte["kind"] = "honig"
    return werte


# ---------------------------------------------------------------------------
# Stockwaagen (beelogger, seit v2.9.88): Messwerte stehen nicht in SCHEMA, weil es
# Hunderttausende werden. Sie gehen deshalb nur ins ZIP-Backup, nicht ins JSON.
# ---------------------------------------------------------------------------
# Reihenfolge wie in den Datenzeilen von beelogger_show.php (nach dem Datum)
MESSWERTE = ("tempHive", "tempOut", "humHive", "humOut", "light", "weight", "battery", "solar",
             "service", "weightRaw", "aux1", "aux2", "aux3")
MESSWERT_SPALTEN = ("ts",) + MESSWERTE
MESSWERTE_SQL = ("CREATE TABLE IF NOT EXISTS scale_readings(scaleId TEXT NOT NULL, ts INTEGER NOT NULL, "
                 + ", ".join(m + " REAL" for m in MESSWERTE) + ", PRIMARY KEY(scaleId,ts)) WITHOUT ROWID")


def init_db():
    con = db()
    con.execute(MESSWERTE_SQL)
    vorhanden = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    neue_produktspalten = set()
    for tabelle, spalten in SCHEMA.items():
        con.execute(f"CREATE TABLE IF NOT EXISTS {tabelle}({', '.join(_spalten_sql(sp) for sp in spalten)})")
        # Migration: jede in SCHEMA definierte, aber fehlende Spalte ergaenzen
        for sp in spalten:
            if sp.name != "id" and not column_exists(con, tabelle, sp.name):
                con.execute(f"ALTER TABLE {tabelle} ADD COLUMN {_spalten_sql(sp)}")
                if tabelle == "honey_products": neue_produktspalten.add(sp.name)
                if (tabelle, sp.name) == ("honey_lots", "fillDay"):
                    con.execute("UPDATE honey_lots SET fillDay=COALESCE(date(createdAt,'localtime'),'')")
    con.executescript("""
        CREATE TABLE IF NOT EXISTS settings(
            key TEXT PRIMARY KEY, value TEXT);
        CREATE INDEX IF NOT EXISTS idx_col_apiary ON colonies(apiaryId);
        CREATE INDEX IF NOT EXISTS idx_ent_colony ON entries(colonyId);
        CREATE INDEX IF NOT EXISTS idx_stirentry_batch ON honey_stir_entries(batchId);
        CREATE INDEX IF NOT EXISTS idx_filling_lot ON honey_fillings(lot);
    """)
    # Bestehende Zeilen ohne updatedAt (vor Einfuehrung dieser Spalte) auf ihr createdAt setzen,
    # damit die "Geaendert"-Spalte nicht leer bleibt.
    con.execute("UPDATE honey_sales SET updatedAt=createdAt WHERE updatedAt IS NULL")
    con.execute("UPDATE honey_costs SET updatedAt=createdAt WHERE updatedAt IS NULL")
    # Standard-Sorten und -Trachten nur bei der Ersteinrichtung: Wer sie alle
    # geloescht hat, bekommt sie nicht beim naechsten Start wieder.
    if "honey_products" not in vorhanden:
        for i, (name, price, grams, color) in enumerate(DEFAULT_HONEY_PRODUCTS):
            con.execute("INSERT INTO honey_products(id,name,price,sizeGrams,active,sortOrder,color,kind,createdAt) VALUES(?,?,?,?,1,?,?,'honig',?)",
                (new_id(), name, price, grams, i, color, now_iso()))
    elif neue_produktspalten:
        for p in con.execute("SELECT id,name FROM honey_products").fetchall():
            zeile_aendern(con, "honey_products", p["id"], produkt_standards(p["name"], neue_produktspalten))
    if "trachten" not in vorhanden:
        for name in ("Frühtracht","Sommertracht","Rapshonig"):
            con.execute("INSERT INTO trachten(id,name,createdAt) VALUES(?,?,?)", (new_id(), name, now_iso()))
    if "hive_parts" not in vorhanden: beuten_anlegen(con)
    if column_exists(con,"entries","photoIds"):
        for r in con.execute("SELECT id, photoIds FROM entries WHERE photos IS NULL").fetchall():
            try: ids = json.loads(r["photoIds"] or "[]")
            except: ids = []
            con.execute("UPDATE entries SET photos=? WHERE id=?",
                        (json.dumps([{"id":p,"caption":""} for p in ids]), r["id"]))
    con.commit(); con.close()

def rows(con, sql, args=()):
    return [dict(r) for r in con.execute(sql, args).fetchall()]

def eintrag_hat_inhalt(e):
    """Steht im Eintrag (aus parse_entry) mehr als Datum und Art? 0, leer und '---' zaehlen nicht."""
    werte=[e.get(f) for f in ("photos","obs","temper","strength","food","demareeAction",
                              "entryHrNr","oxalBlockAction","varroaAnts")]
    werte+=[str(e.get("notes") or "").strip(), *e["obs_extra"].values()]
    return e.get("varroaCount") not in (None,"") or any(w and w not in ("0","---") for w in werte)

def parse_entry(r):
    photos = entry_photos(r); d = dict(r)
    try: d["obs"] = json.loads(d.get("obs") or "[]")
    except: d["obs"] = []
    try: d["obs_extra"] = json.loads(d.get("obs_extra") or "{}")
    except: d["obs_extra"] = {}
    d["photos"] = photos; d.pop("photoIds", None)
    return d

def parse_stir_entry(r):
    d = dict(r)
    try: d["photos"] = json.loads(d.get("photos") or "[]")
    except Exception: d["photos"] = []
    return d

def parse_sale(r):
    d = dict(r)
    try: d["items"] = json.loads(d.get("items") or "[]")
    except Exception: d["items"] = []
    return d

def parse_product(r):
    d = dict(r)
    try: d["giftSetProductIds"] = json.loads(d.get("giftSetProductIds") or "[]")
    except Exception: d["giftSetProductIds"] = []
    return d

def parse_reminder(r):
    d = dict(r)
    try: d["repeatWeekdays"] = json.loads(d.get("repeatWeekdays") or "[]")
    except Exception: d["repeatWeekdays"] = []
    try: d["autoRefs"] = json.loads(d.get("autoRefs") or "[]")
    except Exception: d["autoRefs"] = []
    return d

def photo_ids(photos):
    return [p.get("id") for p in (photos or []) if isinstance(p,dict) and p.get("id")]

def entry_photos(row):
    try: raw = row["photos"]
    except: raw = None
    if raw:
        try: photos = json.loads(raw)
        except: photos = []
        if photos: return photos
    try: rawi = row["photoIds"]
    except: rawi = None
    if rawi:
        try: return [{"id":p,"caption":""} for p in json.loads(rawi)]
        except: pass
    return []

def referenced_photo_ids(con):
    refs=set()
    for r in con.execute("SELECT photos,photoIds FROM entries").fetchall():
        refs.update(photo_ids(entry_photos(r)))
    for r in con.execute("SELECT photos FROM honey_stir_entries").fetchall():
        try: refs.update(photo_ids(json.loads(r["photos"] or "[]")))
        except Exception: pass
    return refs

def delete_photos(con, ids):
    # Erst NACH der DB-Aenderung aufrufen: merkt nur Dateien zum Loeschen vor,
    # auf die kein Eintrag mehr zeigt. Ein per "Foto verschieben" an einen
    # anderen Eintrag gehaengtes Foto bleibt so erhalten, auch wenn der alte
    # Eintrag es abgibt. Geloescht wird erst beim commit() (siehe _Verbindung).
    ids=[p for p in (ids or []) if ID_RE.match(str(p))]
    if not ids: return
    refs=referenced_photo_ids(con)
    for pid in ids:
        if pid in refs: continue
        con.dateien_nach_commit.append(os.path.join(PHOTO_DIR, pid+".jpg"))

FOTO_AUFRAEUMEN_ALTER_S = 24 * 3600     # juengere Dateien nie anfassen
FOTO_AUFRAEUMEN_INTERVALL_S = 24 * 3600
FOTO_VERWAIST_DIR = os.path.join(DATA_DIR, "photos-verwaist")
FOTO_VERWAIST_BEHALTEN_S = 30 * 24 * 3600
FOTO_DATEI_RE = re.compile(r"^([A-Za-z0-9_-]{1,40})\.jpg(\.restore-tmp)?$")


def verwaiste_fotos_zurueckholen(refs):
    """Holt Fotos aus photos-verwaist/ zurueck, auf die (wieder) ein Eintrag zeigt -
    z. B. nach dem Einspielen einer JSON-Sicherung in eine leere Datenbank."""
    zurueck = 0
    for pid in refs:
        alt = os.path.join(FOTO_VERWAIST_DIR, f"{pid}.jpg"); neu = os.path.join(PHOTO_DIR, f"{pid}.jpg")
        if ID_RE.match(str(pid)) and os.path.isfile(alt) and not os.path.exists(neu):
            try: os.replace(alt, neu); zurueck += 1
            except OSError: traceback.print_exc(file=sys.stderr)
    return zurueck


def fotos_aufraeumen(min_alter_s=FOTO_AUFRAEUMEN_ALTER_S):
    """Raeumt verwaiste Fotodateien weg (seit v2.9.61). Sie kommen erst nach
    photos-verwaist/ und werden dort nach 30 Tagen geloescht: Bei leerer oder zu
    alter Datenbank (kaputt, falsche Sicherung eingespielt) sind sonst alle Fotos
    "verwaist" und sofort weg. Ein Foto wird schon beim
    Aufnehmen hochgeladen - bricht man das Formular ab oder stirbt der Tab,
    zeigt kein Eintrag darauf. Geloescht wird nur, was laenger als
    `min_alter_s` unberuehrt ist: ein gerade offenes Formular (Foto hochgeladen,
    Eintrag noch nicht gespeichert) bleibt so sicher erhalten. Dazu Reste
    eines abgebrochenen ZIP-Restores (*.jpg.restore-tmp).
    Liefert {"geloescht", "bytes", "fehlend"} - "geloescht" = weggeraeumt, "fehlend" = Fotos, auf die
    ein Eintrag zeigt, deren Datei es aber nicht gibt (nur gemeldet)."""
    con = db()
    try:
        refs = referenced_photo_ids(con)
    finally:
        con.close()
    verwaiste_fotos_zurueckholen(refs)
    grenze = time.time() - min_alter_s
    geloescht = groesse = 0
    os.makedirs(FOTO_VERWAIST_DIR, exist_ok=True)
    for name in os.listdir(FOTO_VERWAIST_DIR):
        pfad = os.path.join(FOTO_VERWAIST_DIR, name)
        try:
            if FOTO_DATEI_RE.match(name) and os.path.getmtime(pfad) < time.time() - FOTO_VERWAIST_BEHALTEN_S:
                os.remove(pfad)
        except OSError:
            continue
    vorhanden = set()
    try:
        namen = os.listdir(PHOTO_DIR)
    except OSError:
        namen = []
    for name in namen:
        m = FOTO_DATEI_RE.match(name)
        if not m: continue
        pfad = os.path.join(PHOTO_DIR, name)
        if not m.group(2):
            vorhanden.add(m.group(1))
            if m.group(1) in refs: continue
        try:
            st = os.stat(pfad)
            if st.st_mtime > grenze: continue
            if m.group(2): os.remove(pfad)
            else:
                ziel = os.path.join(FOTO_VERWAIST_DIR, name)
                os.replace(pfad, ziel); os.utime(ziel)  # die 30 Tage zaehlen ab jetzt
        except OSError:
            continue
        geloescht += 1; groesse += st.st_size
    return {"geloescht": geloescht, "bytes": groesse, "fehlend": sorted(refs - vorhanden)}


def _fotos_aufraeumen_schleife():
    while True:
        try:
            erg = fotos_aufraeumen()
            if erg["geloescht"] or erg["fehlend"]:
                print(f"Foto-Aufraeumen: {erg['geloescht']} verwaiste Datei(en) weggeraeumt "
                      f"({erg['bytes'] // 1024} KB), {len(erg['fehlend'])} Foto(s) fehlen"
                      + (f": {', '.join(erg['fehlend'][:10])}" if erg["fehlend"] else ""),
                      file=sys.stderr, flush=True)
        except Exception:
            traceback.print_exc(file=sys.stderr)
        time.sleep(FOTO_AUFRAEUMEN_INTERVALL_S)


# ---------------------------------------------------------------------------
# Stockwaagen: Abruf der beelogger-Webseite, Archiv und Auswertung (seit v2.9.88)
# ---------------------------------------------------------------------------
WAAGEN_INTERVALLE_MIN = (15, 30, 45, 60, 120, 180, 240, 360, 480, 720, 1440)   # wie WAAGEN_INTERVALLE in app.js
WAAGEN_INTERVALL_MIN = 60       # Vorgabe, Einstellung "waagenIntervall" (Minuten)
WAAGEN_TIMEOUT_S = 9            # hoechstens drei Abrufe je Waage, die App wartet 30 s
WAAGEN_MAX_BYTES = 64 << 20
WAAGEN_ANSICHTEN = ("week.csv", "month.csv", "beelogger.csv")
KURZER_ZEITRAUM_S = 3600        # so lange gilt eine Zuordnung als Vertipper
_waagen_status = {}             # Waagen-ID -> {"zeit","fehler"}, nur im Speicher
_waagen_lock = threading.Lock()
_waagen_takt = threading.Event()   # Einstellungen geaendert: Wartezeit neu berechnen
WAAGE_ZEILE_RE = re.compile(r'"\d{4}/\d\d/\d\d \d\d:\d\d:\d\d,([^"\\]*)\\n"')
WAAGE_LABELS_RE = re.compile(r'^\s*labels:\s*(\[.*?\]),\s*$', re.M)


def jetzt_ts(): return int(time.time())


def waage_adresse(url, ansicht):
    """Adresse der Waagen-Seite mit der gewuenschten Ansicht (Woche, Monat, Gesamt)."""
    url = (url or "").strip()
    if url and "://" not in url: url = "http://" + url
    teile = urllib.parse.urlsplit(url)
    if teile.scheme not in ("http", "https") or not teile.hostname:
        raise ValueError("Keine gültige Adresse eingetragen")
    pfad = teile.path or "/"
    if pfad.endswith("/"): pfad += "beelogger_show.php"
    return urllib.parse.urlunsplit((teile.scheme, teile.netloc, pfad, "csvdatei=" + ansicht, ""))


def waage_seite_holen(url):
    anfrage = urllib.request.Request(url, headers={"User-Agent": "BeeTown"})
    with urllib.request.urlopen(anfrage, timeout=WAAGEN_TIMEOUT_S) as antwort:
        daten = antwort.read(WAAGEN_MAX_BYTES + 1)
    if len(daten) > WAAGEN_MAX_BYTES: raise ValueError("Die Seite der Waage ist zu groß")
    return daten.decode("utf-8", "replace")


def _messwert(text):
    try: wert = float(text)
    except ValueError: return None
    return wert if math.isfinite(wert) else None


def waage_seite_lesen(seite):
    """Messwerte aus dem Quelltext von beelogger_show.php: Liste von Tupeln wie MESSWERT_SPALTEN.
    Geprueft wird erst der Aufbau. Lieber eine Fehlermeldung als Werte in der falschen Spalte."""
    m = WAAGE_LABELS_RE.search(seite)
    if "new Dygraph(" not in seite or not m:
        raise ValueError("Unter dieser Adresse ist keine beelogger-Waage zu finden")
    try: namen = json.loads(m.group(1))
    except ValueError: raise ValueError("Der Aufbau der beelogger-Seite hat sich geändert")
    if sum("[kg]" in str(n) for n in namen[:9]) > 1:
        raise ValueError("Das ist die Seite für zwei Waagen. Bitte die Adresse der einzelnen Waage eintragen (…D1_1 oder …D1_2)")
    einheiten = {2: "[°C]", 6: "[kg]", 7: "[V]", 8: "[V]", 10: "[kg]"}
    if len(namen) < 14 or any(e not in str(namen[i]) for i, e in einheiten.items()):
        raise ValueError("Der Aufbau der beelogger-Seite hat sich geändert")
    zeilen = []
    spaetestens = jetzt_ts() + 2 * 86400
    for treffer in WAAGE_ZEILE_RE.finditer(seite):
        felder = treffer.group(1).split(",")
        if len(felder) < len(MESSWERTE) + 1 or not felder[-1].isdigit():
            raise ValueError("Der Aufbau der beelogger-Messwerte hat sich geändert")
        ts = int(felder[-1])   # echter Unix-Zeitstempel, damit ist die Sommerzeit egal
        if not 1577836800 <= ts <= spaetestens: continue   # vor 2020: Uhr des Loggers stand
        zeilen.append((ts,) + tuple(_messwert(f) for f in felder[:len(MESSWERTE)]))
    return zeilen


def messwerte_speichern(con, sid, zeilen):
    """Liefert die Zahl der neuen Messwerte. Schon vorhandene werden aufgefrischt: Wer auf der
    beelogger-Seite einen Ausreisser korrigiert, hat ihn damit auch hier berichtigt. Was in BeeTown
    geloescht wurde (scale_locks), bleibt draussen. Geprueft wird beim Schreiben selbst, damit ein
    Loeschen waehrend des Abrufs nicht ins Leere geht."""
    zahl = lambda: con.execute("SELECT COUNT(*) FROM scale_readings WHERE scaleId=?", (sid,)).fetchone()[0]
    vorher = zahl()
    con.executemany(f"INSERT OR REPLACE INTO scale_readings(scaleId,{','.join(MESSWERT_SPALTEN)}) "
                    f"SELECT ?{',?' * len(MESSWERT_SPALTEN)} WHERE NOT EXISTS"
                    "(SELECT 1 FROM scale_locks WHERE scaleId=? AND fromTs<=? AND toTs>?)",
                    ((sid,) + tuple(z) + (sid, z[0], z[0]) for z in zeilen))
    return zahl() - vorher


def waage_abrufen(sid, url, entsperren=None):
    """Holt neue Messwerte einer Waage. Reicht die Wochenansicht nicht bis an die gespeicherten
    Werte heran (BeeTown war lange aus, neue Waage), dann Monat, dann Gesamt.
    entsperren: Sperre, die nach gelungenem Abruf faellt; dafuer wird immer alles geholt."""
    con = db()
    try:
        # Die neuesten Werte geloescht: bis dahin war schon alles da
        letzte = None if entsperren else con.execute(
            "SELECT MAX(ts) FROM (SELECT MAX(ts) AS ts FROM scale_readings WHERE scaleId=? "
            "UNION ALL SELECT MAX(toTs)-1 FROM scale_locks WHERE scaleId=?)", (sid, sid)).fetchone()[0]
    finally: con.close()
    zeilen = []
    for ansicht in WAAGEN_ANSICHTEN if letzte else WAAGEN_ANSICHTEN[-1:]:
        zeilen = waage_seite_lesen(waage_seite_holen(waage_adresse(url, ansicht)))
        if zeilen and letzte and min(z[0] for z in zeilen) <= letzte: break
    con = db()
    try:
        # Waage waehrend des Abrufs geloescht: nichts mehr ablegen
        if not con.execute("SELECT 1 FROM scales WHERE id=? AND COALESCE(deletedAt,'')=''", (sid,)).fetchone(): return 0
        if entsperren: con.execute("DELETE FROM scale_locks WHERE id=? AND scaleId=?", (entsperren, sid))
        neu = messwerte_speichern(con, sid, zeilen)
        con.commit()
        return neu
    finally: con.close()


def beelogger_hinweise(con, sid, letzter, abgerufen):
    """(seit wann stumm oder None, Akku-Hinweis oder ""). Die Grenzen folgen dem Logger-Sketch:
    Mit Gewicht sendet er spaetestens nach 8 Stunden plus Nachtsperre. Ist die Waage leer, geht er
    in den Ruhemodus und meldet sich nur alle 7 Tage."""
    grenze = 8 * 86400 if letzter["weight"] is None else 86400
    stumm = letzter["ts"] if abgerufen and jetzt_ts() - letzter["ts"] > grenze else None
    # Median eines Tages: ein einzelner Wert vom USB-Netzteil (5,85 V) loest nichts aus
    werte = [z[0] for z in con.execute("SELECT battery FROM scale_readings WHERE scaleId=? AND ts>? AND battery IS NOT NULL",
                                       (sid, letzter["ts"] - 86400))]
    if not werte: return stumm, ""
    akku = statistics.median(werte)
    # Eine oder zwei Li-Ion-Zellen: Hinweis, bevor der Logger zu senden aufhoert
    warnung, ende = (3.85, 3.75) if akku < 6 else (7.6, 7.5)
    if akku >= warnung: return stumm, ""
    v = lambda x: f"{x:.2f}".replace(".", ",") + " V"
    return stumm, f"Akku schwach: {v(akku)}. Unter {v(ende)} sendet die Waage nicht mehr."


# Je Waagentyp: wie die Messwerte geholt werden und wann etwas nicht stimmt. Volk, Archiv und
# Auswertung sind fuer alle gleich. Die Namen fuer die Auswahl stehen in WAAGEN_TYPEN in app.js.
WAAGENTYPEN = {"beelogger": {"abrufen": waage_abrufen, "hinweise": beelogger_hinweise}}


def waagen_hinweise(con, w, letzter):
    """Hinweise zu einer Waage als fertige Saetze: (alle, davon auf die Startseite)."""
    status = _waagen_status.get(w["id"], {})
    fehler, typ = status.get("fehler", ""), WAAGENTYPEN.get(w["typ"])
    if w["deletedAt"] or not typ: return ([fehler] if fehler and not w["deletedAt"] else []), []
    stumm, akku = typ["hinweise"](con, w["id"], letzter, bool(status)) if letzter else (None, "")
    wichtig = []
    if stumm:
        wichtig.append(f"Seit {datetime.fromtimestamp(stumm).strftime('%d.%m.%Y %H:%M')} keine Daten." + (f" {fehler}." if fehler else ""))
    if akku: wichtig.append(akku)
    return wichtig + ([fehler] if fehler and not stumm else []), wichtig


def startseite_hinweise(con):
    """Nur Waagen, auf denen ein Volk steht: eine Waage im Lager soll nicht dauernd warnen."""
    erg = []
    for w in rows(con, "SELECT * FROM scales WHERE COALESCE(deletedAt,'')='' ORDER BY name"):
        voelker = [z[0] for z in con.execute("SELECT colonyName FROM scale_periods WHERE scaleId=? AND toTs=0 ORDER BY colonyName", (w["id"],))]
        texte = waagen_hinweise(con, w, letzte_messung(con, [(w["id"], 0, IMMER)]))[1] if voelker else []
        if texte: erg.append({"waage": w["name"], "voelker": voelker, "texte": texte})
        for z in con.execute("SELECT colonyId,colonyName FROM scale_periods WHERE scaleId=? AND toTs=0 ORDER BY colonyName", (w["id"],)).fetchall():
            wichtig = volk_lage(con, z["colonyId"], rows(con, ZEITRAEUME_SQL + "WHERE p.colonyId=?", (z["colonyId"],)))["wichtig"]
            if wichtig: erg.append({"waage": w["name"], "voelker": [z["colonyName"]], "texte": wichtig})
    return erg


def waagen_abrufen(nur=None, entsperren=None):
    """Alle Waagen (oder die eine) abrufen. Ein Fehler betrifft nur die jeweilige Waage."""
    with _waagen_lock:
        con = db()
        try:
            zeitraeume_abgleichen(con); con.commit()
            waagen = con.execute("SELECT id,url,typ FROM scales WHERE COALESCE(deletedAt,'')=''").fetchall()
        finally: con.close()
        neu = 0
        for w in waagen:
            if nur not in (None, w["id"]) or not (w["url"] or "").strip(): continue
            fehler = ""
            try:
                if w["typ"] not in WAAGENTYPEN: raise ValueError("Diesen Waagentyp kennt BeeTown nicht")
                neu += WAAGENTYPEN[w["typ"]]["abrufen"](w["id"], w["url"], entsperren)
            except urllib.error.HTTPError as e: fehler = f"Der Waagen-Server meldet Fehler {e.code}"
            except ValueError as e: fehler = str(e)
            except (OSError, http.client.HTTPException): fehler = "Der Waagen-Server ist nicht erreichbar"
            except Exception:
                traceback.print_exc(file=sys.stderr); fehler = "Unerwarteter Fehler beim Abruf"
            if fehler and fehler != _waagen_status.get(w["id"], {}).get("fehler"):
                print(f"Waagen-Abruf {w['id']}: {fehler}", file=sys.stderr, flush=True)
            _waagen_status[w["id"]] = {"zeit": now_iso(), "fehler": fehler}
        return neu


def waagen_intervall_s():
    """Abrufabstand aus den Einstellungen in Sekunden, bei fehlendem oder ungueltigem Wert die Vorgabe."""
    try:
        con = db()
        try: zeile = con.execute("SELECT value FROM settings WHERE key='waagenIntervall'").fetchone()
        finally: con.close()
        minuten = int(zeile["value"]) if zeile else WAAGEN_INTERVALL_MIN
    except (sqlite3.Error, TypeError, ValueError): minuten = WAAGEN_INTERVALL_MIN
    return 60 * (minuten if minuten in WAAGEN_INTERVALLE_MIN else WAAGEN_INTERVALL_MIN)


def waagen_warten(beginn):
    """Wartet bis zum naechsten Abruf, gerechnet ab beginn (time.monotonic). Ein geaendertes Intervall gilt sofort."""
    while True:
        _waagen_takt.clear()       # vor dem Lesen, sonst ginge eine Aenderung dazwischen verloren
        rest = beginn + waagen_intervall_s() - time.monotonic()
        if rest <= 0: return
        _waagen_takt.wait(rest)


def _waagen_schleife():
    while True:
        beginn = time.monotonic()
        try: waagen_abrufen()
        except Exception: traceback.print_exc(file=sys.stderr)
        waagen_warten(beginn)


def zeitraeume_abgleichen(con):
    """Haelt scale_periods aktuell. Nach jeder Aenderung an Voelkern, Standorten und Waagen
    aufrufen (vor dem commit). Eine Waage kann unter zwei Voelkern stehen, dann laufen zwei Zeitraeume."""
    jetzt = jetzt_ts()
    soll = {(r["scaleId"], r["colonyId"]): dict(r) for r in con.execute("""
        SELECT s.id AS scaleId,c.id AS colonyId,c.name AS colonyName,c.apiaryId,COALESCE(a.name,'') AS apiaryName,
               COALESCE(c.queenYear,'') AS queenYear,COALESCE(c.queenNr,'') AS queenNr
        FROM colonies c JOIN scales s ON s.id=c.scaleId LEFT JOIN apiaries a ON a.id=c.apiaryId
        WHERE c.archived=0 AND COALESCE(s.deletedAt,'')=''""")}
    for p in con.execute("SELECT * FROM scale_periods WHERE toTs=0").fetchall():
        neu = soll.get((p["scaleId"], p["colonyId"]))
        kurz = jetzt - p["fromTs"] < KURZER_ZEITRAUM_S
        if neu:
            andere_koenigin = any(p[k] and p[k] != neu[k] for k in ("queenYear", "queenNr"))
            if kurz or (p["apiaryId"] == neu["apiaryId"] and not andere_koenigin):
                del soll[(p["scaleId"], p["colonyId"])]
                # nur umbenannt oder Angaben ergaenzt: derselbe Zeitraum
                if any(p[k] != neu[k] for k in neu): zeile_aendern(con, "scale_periods", p["id"], neu)
                continue
        elif kurz:
            con.execute("DELETE FROM scale_periods WHERE id=?", (p["id"],)); continue
        con.execute("UPDATE scale_periods SET toTs=? WHERE id=?", (jetzt, p["id"]))
    for neu in soll.values():
        zeile_einfuegen(con, "scale_periods", {**neu, "id": new_id(), "fromTs": jetzt, "toTs": 0, "createdAt": now_iso()})


def zeitraum_loeschen(con, pid):
    """Zuordnung Waage-Volk ganz streichen, als haette es sie nie gegeben. Die Messwerte bleiben bei der Waage."""
    p = con.execute("SELECT * FROM scale_periods WHERE id=?", (pid,)).fetchone()
    if not p: return False
    if not p["toTs"]: con.execute("UPDATE colonies SET scaleId='' WHERE id=? AND scaleId=?", (p["colonyId"], p["scaleId"]))
    con.execute("DELETE FROM scale_periods WHERE id=?", (pid,))
    eingriffe_aufraeumen(con); return True


def waage_loeschen(con, sid):
    """Waage mit allen Messwerten und Zuordnungen endgueltig loeschen. Das normale Loeschen hebt sie im Archiv auf."""
    if not con.execute("SELECT 1 FROM scales WHERE id=?", (sid,)).fetchone(): return False
    con.execute("UPDATE colonies SET scaleId='' WHERE scaleId=?", (sid,))
    for t in ("scale_readings", "scale_periods", "scale_locks"): con.execute(f"DELETE FROM {t} WHERE scaleId=?", (sid,))
    con.execute("DELETE FROM scales WHERE id=?", (sid,))
    _waagen_status.pop(sid, None)
    eingriffe_aufraeumen(con); return True


def eingriffe_aufraeumen(con):
    """Gemerkte Eingriffe geloeschter Voelker braucht es nur, solange ein Zeitraum auf sie zeigt."""
    con.execute("DELETE FROM scale_events WHERE colonyId NOT IN (SELECT colonyId FROM scale_periods)")


def eingriff_text(e):
    """Kurzfassung eines Stockkarten-Eintrags fuer die Gewichtskurve."""
    try: extra = json.loads(e["obs_extra"] or "{}")
    except ValueError: extra = {}
    if not isinstance(extra, dict): extra = {}
    teile = []
    if e["type"] and not (e["type"] == "Fütterung" and extra.get("fuetterType")): teile.append(e["type"])
    if extra.get("fuetterType"):
        menge = str(extra.get("fuetterMenge") or "").strip()
        teile.append("Fütterung " + (menge.replace(".", ",") + " L " if menge else "") + str(extra["fuetterType"]))
    if e["entryHrNr"]: teile.append("Honigraum" + ("" if e["entryHrNr"] == "--" else " " + str(e["entryHrNr"])) + " aufgesetzt")
    if e["demareeAction"]: teile.append("Demaree")
    if e["oxalBlockAction"]: teile.append("Oxalsäure")
    if (e["notes"] or "").strip(): teile.append(e["notes"].strip())
    return " · ".join(teile) or "Eintrag"


def eingriffe_merken(con, cid):
    """Vor dem Loeschen eines Volks, das auf einer Waage stand: seine Eintraege als Text aufheben."""
    if not con.execute("SELECT 1 FROM scale_periods WHERE colonyId=?", (cid,)).fetchone(): return
    for e in con.execute("SELECT * FROM entries WHERE colonyId=?", (cid,)).fetchall():
        zeile_einfuegen(con, "scale_events", {"id": new_id(), "colonyId": cid, "date": e["date"] or "",
                                              "text": eingriff_text(e), "createdAt": now_iso()})


def _tag(ts): return datetime.fromtimestamp(ts).strftime("%Y-%m-%d")


EINGRIFF_AB_KG = 3.0   # Sprung an einem Tag mit Stockkarten-Eintrag: Eingriff, keine Tracht


IMMER = 4102444800     # offenes Ende eines Abschnitts (1.1.2100)
ZEITRAEUME_SQL = "SELECT p.*,COALESCE(s.name,'') AS scaleName FROM scale_periods p LEFT JOIN scales s ON s.id=p.scaleId "


def abschnitte(zeitraeume):
    """Messreihe eines Volks: [(Waage, von, bis)], zeitlich geordnet. Umzug und neue Koenigin
    trennen nicht, nur ein Waagenwechsel oder eine Zeit ohne Waage."""
    teile = []
    for z in sorted(zeitraeume, key=lambda z: z["fromTs"]):
        sid, von, bis = z["scaleId"], z["fromTs"], z["toTs"] or IMMER
        if teile:
            vsid, vvon, vbis = teile[-1]
            if vsid == sid and von - vbis <= 120: teile[-1] = (sid, vvon, max(vbis, bis)); continue
            # von Hand geaendert und ueberlappend: die spaeter aufgestellte Waage gilt
            if von < vbis: teile[-1] = (vsid, vvon, von)
        teile.append((sid, von, bis))
    return teile


def tageswerte(con, teile, von, bis, eingriffstage=()):
    """Je Kalendertag das letzte Gewicht und die Zunahme gegenueber dem Vortag. Abends sind die
    Flugbienen zu Hause, deshalb Tagesende gegen Tagesende. Fehlt der Vortag, bleibt die Zunahme leer,
    ebenso am Tag eines Waagenwechsels: zwei Waagen zeigen nie genau dasselbe.
    eingriff: Honigraum, Ernte oder Futter statt Tracht, siehe bereinigte_tage()."""
    erg = []
    for sid, a, b in teile:
        vortag = None
        for z in con.execute("""
                SELECT date(ts,'unixepoch','localtime') AS tag,MAX(ts) AS ts,weight FROM scale_readings
                WHERE scaleId=? AND ts>=? AND ts<? AND weight IS NOT NULL GROUP BY tag ORDER BY tag""",
                (sid, max(a, von - 2 * 86400), min(b, bis))).fetchall():
            diff = None
            if vortag and (datetime.fromisoformat(z["tag"]) - datetime.fromisoformat(vortag["tag"])).days == 1:
                diff = round(z["weight"] - vortag["weight"], 3)
            if z["tag"] >= _tag(von):
                if erg and erg[-1]["tag"] == z["tag"]: erg.pop()   # Tag des Waagenwechsels
                erg.append({"tag": z["tag"], "gewicht": round(z["weight"], 3), "diff": diff, "waage": sid,
                            "eingriff": diff is not None and abs(diff) >= EINGRIFF_AB_KG and z["tag"] in eingriffstage})
            vortag = z
    return erg


KURVEN_PUNKTE = 700


def messreihe(con, teile, von, bis):
    """Messwerte fuer die Kurven, bei langen Zeitraeumen zu Mittelwerten zusammengefasst.
    Zwischen zwei Abschnitten steht ein leerer Punkt, dort reisst die Linie ab."""
    schritt = max(1, (bis - von) // KURVEN_PUNKTE)
    punkte = []
    for sid, a, b in teile:
        zeilen = con.execute("""
            SELECT MAX(ts) AS t,AVG(weight) AS g,AVG(tempOut) AS a,AVG(battery) AS b,AVG(solar) AS s
            FROM scale_readings WHERE scaleId=? AND ts>=? AND ts<? GROUP BY ts/? ORDER BY t""",
            (sid, max(a, von), min(b, bis), schritt)).fetchall()
        if zeilen and punkte: punkte.append([max(a, von), None, None, None, None])
        punkte += [[z["t"]] + [None if z[k] is None else round(z[k], 3) for k in "gabs"] for z in zeilen]
    return {"schritt": schritt, "punkte": punkte}


def letzte_messung(con, teile, bedingung=""):
    for sid, a, b in reversed(teile):
        z = con.execute(f"SELECT * FROM scale_readings WHERE scaleId=? AND ts>=? AND ts<? {bedingung} "
                        "ORDER BY ts DESC LIMIT 1", (sid, a, b)).fetchone()
        if z: return dict(z)
    return None


def waage_ereignisse(con, zeitraeume, von_tag, bis_tag):
    """Stockkarten-Eintraege der Voelker, solange sie auf dieser Waage standen."""
    ereignisse = []
    for cid in {z["colonyId"] for z in zeitraeume}:
        name = next(z["colonyName"] for z in zeitraeume if z["colonyId"] == cid)
        eintraege = [(e["date"], eingriff_text(e)) for e in con.execute(
            "SELECT * FROM entries WHERE colonyId=? AND substr(date,1,10) BETWEEN ? AND ?", (cid, von_tag, bis_tag))]
        eintraege += [(e["date"], e["text"]) for e in con.execute(
            "SELECT * FROM scale_events WHERE colonyId=? AND substr(date,1,10) BETWEEN ? AND ?", (cid, von_tag, bis_tag))]
        for datum, text in eintraege:
            if any(z["colonyId"] == cid and _tag(z["fromTs"]) <= datum[:10]
                   and (not z["toTs"] or datum[:10] <= _tag(z["toTs"])) for z in zeitraeume):
                ereignisse.append({"tag": datum[:10], "volk": name, "text": text})
    return sorted(ereignisse, key=lambda e: e["tag"])


def waagen_uebersicht(con):
    """Alle Waagen (Geraete) mit letztem Stand und den Voelkern, die darauf stehen oder standen."""
    zeitraeume = rows(con, ZEITRAEUME_SQL + "ORDER BY p.fromTs DESC")
    erg = []
    for w in rows(con, "SELECT * FROM scales ORDER BY name"):
        teile, status = [(w["id"], 0, IMMER)], _waagen_status.get(w["id"], {})
        letzter = letzte_messung(con, teile)
        erg.append({**w, "deletedAt": w["deletedAt"] or "",
                    "zeitraeume": [z for z in zeitraeume if z["scaleId"] == w["id"]],
                    "letzter": letzter, "gewicht": letzte_messung(con, teile, "AND weight IS NOT NULL"),
                    "hinweise": waagen_hinweise(con, w, letzter)[0],
                    "abgerufen": status.get("zeit", ""), "fehler": status.get("fehler", "")})
    return erg


def voelker_uebersicht(con, anzahl_tage=30):
    """Alle Voelker, die auf einer Waage stehen oder standen, mit den Tageswerten der letzten Tage
    (heute eingeschlossen). Die Reihe laeuft ueber einen Waagenwechsel hinweg weiter."""
    jetzt = jetzt_ts()
    von = int((datetime.combine(datetime.fromtimestamp(jetzt).date(), datetime.min.time())
               - timedelta(days=anzahl_tage - 1)).timestamp())
    je_volk = {}
    for z in rows(con, ZEITRAEUME_SQL + "ORDER BY p.fromTs DESC"): je_volk.setdefault(z["colonyId"], []).append(z)
    erg = []
    for cid, zeitraeume in je_volk.items():
        teile, neu = abschnitte(zeitraeume), zeitraeume[0]
        offen = next((z for z in zeitraeume if not z["toTs"]), None)
        letzter = letzte_messung(con, teile)
        if not offen and not letzter: continue
        volk = con.execute("SELECT c.name,COALESCE(a.name,'') AS ort FROM colonies c LEFT JOIN apiaries a ON a.id=c.apiaryId "
                           "WHERE c.id=? AND c.archived=0", (cid,)).fetchone()
        waage = offen and con.execute("SELECT * FROM scales WHERE id=?", (offen["scaleId"],)).fetchone()
        lage = volk_lage(con, cid, zeitraeume) if offen else {"tracht": None, "futter": None, "hinweise": []}
        erg.append({"id": cid, "name": volk["name"] if volk else neu["colonyName"],
                    "apiaryId": neu["apiaryId"] if volk else "", "tracht": lage["tracht"], "futter": lage["futter"],
                    "apiaryName": volk["ort"] if volk else neu["apiaryName"],
                    "scaleId": waage["id"] if waage else "", "scaleName": waage["name"] if waage else "",
                    "url": waage["url"] if waage else "",
                    "hinweise": waagen_hinweise(con, waage, letzte_messung(con, [(waage["id"], 0, IMMER)]))[0] + lage["hinweise"] if waage else [],
                    "zeitraeume": zeitraeume, "letzter": letzter,
                    "gewicht": letzte_messung(con, teile, "AND weight IS NOT NULL"),
                    "tage": bereinigte_tage(con, teile, zeitraeume, von, jetzt + 2 * 86400)[0]})
    return erg


def reihe_details(con, teile, zeitraeume, von, bis):
    ereignisse = waage_ereignisse(con, zeitraeume, _tag(von), _tag(bis - 1))
    namen = {z["scaleId"]: z["scaleName"] for z in zeitraeume}
    for (alt, _, _), (neu, seit, _) in zip(teile, teile[1:]):
        if alt != neu and von <= seit < bis:
            ereignisse.append({"tag": _tag(seit), "volk": "", "text": f"Waagenwechsel: {namen[alt]} → {namen[neu]}"})
    grenzen = [g for g in (con.execute("SELECT MIN(ts),MAX(ts),COUNT(*) FROM scale_readings WHERE scaleId=? AND ts>=? AND ts<?",
                                       t).fetchone() for t in teile) if g[2]]
    return {"zeitraeume": zeitraeume, "von": von, "bis": bis,
            "messwerte": {"von": min((g[0] for g in grenzen), default=None), "bis": max((g[1] for g in grenzen), default=None),
                          "anzahl": sum(g[2] for g in grenzen)},
            **messreihe(con, teile, von, bis), "tage": bereinigte_tage(con, teile, zeitraeume, von, bis)[0],
            "ereignisse": sorted(ereignisse, key=lambda e: e["tag"])}


# ---------------------------------------------------------------------------
# Auswertung je Volk (seit v2.9.90). Startwerte nach Lehrbuch und Logger-Takt, noch nicht an
# einer echten Saison geeicht - zum Nachstellen stehen sie alle hier.
SPRUNG_AB_KG, SPRUNG_KG_JE_H = 1.0, 2.0   # schneller traegt kein Volk ein, also Eingriff oder Schwarm
SPRUNG_FENSTER_S = 3 * 3600               # laengster Abstand zweier Messwerte, zugleich Dauer eines Eingriffs
SCHWARM_KG, SCHWARM_MONATE, SCHWARM_UHR = (1.0, 4.0), range(4, 9), range(8, 19)
TRACHT_TAG_KG, TRACHT_PAUSE_TAGE, TRACHT_MIN_TAGE, TRACHT_MIN_KG = 0.5, 4, 3, 3.0
TRACHT_MONATE = range(3, 10)              # im Winter ist ein Zuwachs Schnee oder Regen
VERBRAUCH_TAGE, VERBRAUCH_MIN_TAGE = 28, 14
FUTTER_KNAPP_KG = 5.0
LAGE_TAGE = 120
# Diese Eintraege aendern das Gewicht nicht und erklaeren deshalb keinen Sprung
NUR_MESSUNG = ("Varroa-Zählung", "Gewichtserfassung", "Gewichtskontrolle")


def eingriffstage(ereignisse):
    def zaehlt(text):
        teile = text.split(" · ")
        return teile[0] not in NUR_MESSUNG or any(t.startswith(("Fütterung", "Honigraum", "Demaree")) for t in teile)
    return {e["tag"] for e in ereignisse if zaehlt(e["text"])}


def spruenge(con, teile, von, bis):
    """Ploetzliche, bleibende Gewichtsaenderungen: [{"ts","tag","kg","abends"}]. Wird die Beute nur
    angehoben, hebt sich die Gruppe wieder auf. abends: letztes Gewicht des Tages minus Gewicht davor."""
    erg = []
    for sid, a, b in teile:
        a, b = max(a, von), min(b, bis)
        gruppen = []
        for z in con.execute("""
                SELECT * FROM (SELECT ts,weight,LAG(ts) OVER w AS vts,LAG(weight) OVER w AS vg FROM scale_readings
                WHERE scaleId=? AND ts>=? AND ts<? AND weight IS NOT NULL WINDOW w AS (ORDER BY ts))
                WHERE ts-vts<=? AND ABS(weight-vg)>=MAX(?,?*(ts-vts)/3600.0) ORDER BY ts""",
                (sid, a, b, SPRUNG_FENSTER_S, SPRUNG_AB_KG, SPRUNG_KG_JE_H)).fetchall():
            if gruppen and z["ts"] - gruppen[-1][-1]["ts"] <= SPRUNG_FENSTER_S: gruppen[-1].append(z)
            else: gruppen.append([z])
        for g in gruppen:
            kg = round(g[-1]["weight"] - g[0]["vg"], 2)
            werte = lambda wo, t: [x[0] for x in con.execute(
                f"SELECT weight FROM scale_readings WHERE scaleId=? AND ts>=? AND ts<? AND weight IS NOT NULL AND {wo} LIMIT 3", (sid, a, b, t))]
            davor, danach = werte("ts<=? ORDER BY ts DESC", g[0]["vts"]), werte("ts>=? ORDER BY ts", g[-1]["ts"])
            if len(danach) < 2 or abs(kg) < SPRUNG_AB_KG: continue   # noch offen oder nur angehoben
            bleibt = statistics.median(danach) - statistics.median(davor)
            if abs(bleibt) < SPRUNG_AB_KG or bleibt * kg < 0: continue
            tag = _tag(g[0]["ts"])
            abend = con.execute("SELECT weight FROM scale_readings WHERE scaleId=? AND ts>=? AND ts<? AND weight IS NOT NULL "
                                "AND date(ts,'unixepoch','localtime')=? ORDER BY ts DESC LIMIT 1", (sid, a, b, tag)).fetchone()
            erg.append({"ts": g[0]["ts"], "tag": tag, "kg": kg, "abends": round(abend[0] - g[0]["vg"], 2)})
    return erg


def bereinigte_tage(con, teile, zeitraeume, von, bis):
    """(Tageswerte, Auffaelligkeiten ohne Stockkarten-Eintrag). Aus diff sind Ernte, Honigraum, Futter
    und andere Spruenge herausgerechnet, der Zuwachs des Tages bleibt; eingriff = True markiert das.
    Laesst sich der Sprung nicht abgrenzen (zu wenige Messwerte), ist diff an so einem Tag leer."""
    bekannt = eingriffstage(waage_ereignisse(con, zeitraeume, _tag(von), _tag(bis - 1)))
    abzug, auffaellig = {}, []
    for sp in spruenge(con, teile, von, bis):
        t, art = datetime.fromtimestamp(sp["ts"]), ""
        if sp["tag"] not in bekannt:
            # Flugbienen kommen bis abends zurueck, ein Schwarm nicht
            if (SCHWARM_KG[0] <= -sp["kg"] <= SCHWARM_KG[1] and t.month in SCHWARM_MONATE and t.hour in SCHWARM_UHR
                    and sp["abends"] <= sp["kg"] / 2): art = "schwarm"
            elif abs(sp["kg"]) >= EINGRIFF_AB_KG: art = "sprung"
            else: continue   # zu klein fuer eine Nachfrage, bleibt im Zuwachs
            auffaellig.append({"art": art, "ts": sp["ts"], "tag": sp["tag"], "kg": sp["kg"]})
        abzug[sp["tag"]] = abzug.get(sp["tag"], 0) + sp["kg"]
    tage = tageswerte(con, teile, von, bis, bekannt)
    for t in tage:
        if t["diff"] is not None and t["tag"] in abzug:
            t["diff"], t["eingriff"] = round(t["diff"] - abzug[t["tag"]], 3), True
        elif t["eingriff"]: t["diff"] = None
    return tage, auffaellig


def _tage_zwischen(a, b): return (datetime.fromisoformat(b) - datetime.fromisoformat(a)).days


def trachten(tage, heute_iso):
    """Zusammenhaengende Zeiten mit Eintrag: mindestens 3 Trachttage, hoechstens 4 Tage Pause dazwischen."""
    gruppen = []
    for t in tage:
        if t["diff"] is None or t["diff"] < TRACHT_TAG_KG or int(t["tag"][5:7]) not in TRACHT_MONATE: continue
        if gruppen and _tage_zwischen(gruppen[-1][-1]["tag"], t["tag"]) <= TRACHT_PAUSE_TAGE + 1: gruppen[-1].append(t)
        else: gruppen.append([t])
    erg = []
    for g in gruppen:
        von, bis = g[0]["tag"], g[-1]["tag"]
        kg = sum(t["diff"] for t in tage if t["diff"] is not None and von <= t["tag"] <= bis)
        if len(g) < TRACHT_MIN_TAGE or kg < TRACHT_MIN_KG: continue
        bester = max(g, key=lambda t: t["diff"])
        erg.append({"von": von, "bis": bis, "kg": round(kg, 1), "trachttage": len(g),
                    "laeuft": _tage_zwischen(bis, heute_iso) <= TRACHT_PAUSE_TAGE,
                    "besterTag": bester["tag"], "besterKg": round(bester["diff"], 1)})
    return erg


def _jahresgrenzen(jahr): return tuple(int(datetime(j, 1, 1).timestamp()) for j in (jahr, jahr + 1))


def auswertung_jahr(con, zeitraeume, jahr):
    """Saison (Maerz bis September), Trachten, Monate und Auffaelligkeiten eines Kalenderjahrs."""
    tage, auffaellig = bereinigte_tage(con, abschnitte(zeitraeume), zeitraeume, *_jahresgrenzen(jahr))
    gewertet = [t for t in tage if t["diff"] is not None]
    saison = [t for t in gewertet if int(t["tag"][5:7]) in TRACHT_MONATE]
    bester = max(saison, key=lambda t: t["diff"], default=None)
    monate = {}
    for t in gewertet: monate.setdefault(int(t["tag"][5:7]), []).append(t["diff"])
    return {"jahr": jahr, "trachten": trachten(tage, _tag(jetzt_ts())), "auffaellig": auffaellig,
            "saison": {"kg": round(sum(t["diff"] for t in saison), 1), "tage": len(saison),
                       "trachttage": sum(t["diff"] >= TRACHT_TAG_KG for t in saison),
                       "besterTag": bester["tag"] if bester else "", "besterKg": round(bester["diff"], 1) if bester else None},
            "monate": [{"monat": m, "kg": round(sum(w), 1), "tage": len(w)} for m, w in sorted(monate.items())]}


# ---------------------------------------------------------------------------
# Archivseite: ein Jahr, alle Voelker, dazu Messwerte ohne Volk und Loeschen (seit v3.0.04)
# ---------------------------------------------------------------------------
def _zaehlen(con, teile):
    """(Anzahl, erster, letzter Messwert) ueber mehrere Abschnitte"""
    z = [con.execute("SELECT COUNT(*),MIN(ts),MAX(ts) FROM scale_readings WHERE scaleId=? AND ts>=? AND ts<?", t).fetchone() for t in teile]
    z = [x for x in z if x[0]]
    return sum(x[0] for x in z), min((x[1] for x in z), default=None), max((x[2] for x in z), default=None)


def _zuschneiden(teile, von, bis):
    return [(sid, max(a, von), min(b, bis)) for sid, a, b in teile if max(a, von) < min(b, bis)]


def ohne_volk(zeitraeume, sid, von, bis):
    """Abschnitte von [von, bis), in denen kein Volk auf der Waage stand"""
    frei = []
    for z in sorted((z for z in zeitraeume if z["scaleId"] == sid), key=lambda z: z["fromTs"]):
        if z["fromTs"] > von: frei.append((sid, von, min(z["fromTs"], bis)))
        von = max(von, z["toTs"] or IMMER)
        if von >= bis: break
    if von < bis: frei.append((sid, von, bis))
    return [f for f in frei if f[1] < f[2]]


def waagen_archiv(con, jahr=None):
    """Ein Kalenderjahr (ohne Angabe das juengste mit Messwerten): Saison je Volk mit Vorjahr,
    Messwerte ohne Volk und die geloeschten Zeitraeume."""
    waagen = {w["id"]: w for w in rows(con, "SELECT * FROM scales ORDER BY name")}
    jahre = set()
    for sid in waagen:
        _, a, b = _zaehlen(con, [(sid, 0, IMMER)])
        if a is None: continue
        jahre |= {j for j in range(datetime.fromtimestamp(a).year, datetime.fromtimestamp(b).year + 1) if con.execute(
            "SELECT 1 FROM scale_readings WHERE scaleId=? AND ts>=? AND ts<? LIMIT 1", (sid, *_jahresgrenzen(j))).fetchone()}
    if jahr is None: jahr = max(jahre, default=datetime.fromtimestamp(jetzt_ts()).year)
    von, bis = _jahresgrenzen(jahr)
    alle, je_volk, voelker = rows(con, ZEITRAEUME_SQL + "ORDER BY p.fromTs"), {}, []
    for z in alle: je_volk.setdefault(z["colonyId"], []).append(z)
    for cid, zeitraeume in je_volk.items():
        anzahl, erster, letzter = _zaehlen(con, _zuschneiden(abschnitte(zeitraeume), von, bis))
        if not anzahl: continue
        im_jahr = [z for z in zeitraeume if z["fromTs"] < bis and (z["toTs"] or IMMER) > von]
        volk = con.execute("SELECT archived FROM colonies WHERE id=?", (cid,)).fetchone()
        a = auswertung_jahr(con, zeitraeume, jahr)
        davor = auswertung_jahr(con, zeitraeume, jahr - 1)["saison"] if jahr - 1 in jahre else None
        eindeutig = lambda k: list(dict.fromkeys(z[k] for z in im_jahr if z[k]))
        voelker.append({"id": cid, "name": im_jahr[-1]["colonyName"], "orte": eindeutig("apiaryName"), "waagen": eindeutig("scaleName"),
                        "status": "gelöscht" if not volk else "archiviert" if volk["archived"] else "",
                        "anzahl": anzahl, "von": erster, "bis": letzter, "trachten": len(a["trachten"]), **a["saison"],
                        "vorjahr": davor if davor and davor["tage"] else None})
    rest = []
    for sid, w in waagen.items():
        anzahl, erster, letzter = _zaehlen(con, ohne_volk(alle, sid, von, bis))
        if anzahl: rest.append({"id": sid, "name": w["name"], "entfernt": bool(w["deletedAt"]), "anzahl": anzahl, "von": erster, "bis": letzter})
    sperren = [{**s, "name": w["name"], "aufhebbar": bool((w["url"] or "").strip() and not w["deletedAt"])}
               for s in rows(con, "SELECT * FROM scale_locks ORDER BY fromTs DESC") if (w := waagen.get(s["scaleId"]))]
    return {"jahr": jahr, "jahre": sorted(jahre | {jahr}, reverse=True), "voelker": voelker, "ohneVolk": rest, "sperren": sperren}


def messwerte_loeschen(con, art, rid, von, bis, nur_pruefen):
    """Messwerte eines Volks oder einer Waage in [von, bis) loeschen und fuer den Abruf sperren.
    nur_pruefen: nur sagen, was betroffen waere. None, wenn es Volk oder Waage nicht gibt."""
    alle = rows(con, ZEITRAEUME_SQL + "ORDER BY p.fromTs")
    if art == "volk": teile = abschnitte([z for z in alle if z["colonyId"] == rid])
    else: teile = [(rid, 0, IMMER)] if con.execute("SELECT 1 FROM scales WHERE id=?", (rid,)).fetchone() else []
    if not teile: return None
    # Kuenftige Messwerte duerfen nicht unter die Sperre fallen ("ganzes Jahr" mitten im Jahr)
    letzter = _zaehlen(con, teile)[2]
    teile = [t for t in _zuschneiden(teile, von, min(bis, max(jetzt_ts(), letzter or 0) + 1)) if _zaehlen(con, [t])[0]]
    anzahl, erster, letzter = _zaehlen(con, teile)
    namen, frei = {}, 0
    for sid, a, b in teile:
        for z in (z for z in alle if z["scaleId"] == sid):
            n = _zaehlen(con, _zuschneiden([(sid, z["fromTs"], z["toTs"] or IMMER)], a, b))[0]
            if n: namen[z["colonyId"]] = (z["colonyName"], namen.get(z["colonyId"], ("", 0))[1] + n)
        frei += _zaehlen(con, ohne_volk(alle, sid, a, b))[0]
    waagen = [con.execute("SELECT url,deletedAt FROM scales WHERE id=?", (sid,)).fetchone() for sid in {t[0] for t in teile}]
    erg = {"anzahl": anzahl, "von": erster, "bis": letzter, "voelker": [{"name": n, "anzahl": x} for n, x in namen.values()],
           "ohneVolk": frei, "aufhebbar": all(w and (w["url"] or "").strip() and not w["deletedAt"] for w in waagen)}
    if nur_pruefen: return erg
    for sid, a, b in teile:
        # Schon gesperrtes innerhalb des neuen Zeitraums geht in der neuen Sperre auf
        alt = con.execute("SELECT COALESCE(SUM(anzahl),0) FROM scale_locks WHERE scaleId=? AND fromTs>=? AND toTs<=?", (sid, a, b)).fetchone()[0]
        con.execute("DELETE FROM scale_locks WHERE scaleId=? AND fromTs>=? AND toTs<=?", (sid, a, b))
        weg = con.execute("DELETE FROM scale_readings WHERE scaleId=? AND ts>=? AND ts<?", (sid, a, b)).rowcount
        zeile_einfuegen(con, "scale_locks", {"id": new_id(), "scaleId": sid, "fromTs": a, "toTs": b, "anzahl": alt + weg, "createdAt": now_iso()})
    return erg


# ---------------------------------------------------------------------------
# Beutengewichte: Teile, Standardsetups und das Leergewicht je Volk (seit v3.0.01)
# ---------------------------------------------------------------------------
BEUTE_MAX_KG, BEUTE_MAX_ANZAHL = 200, 99

def beuten_anlegen(con):
    """Teileliste nach Christians Vorgabe, ohne Gewichte: die traegt jeder nach dem Wiegen selbst ein."""
    ids = {}
    teile = [(f"{g}er Dadant", n) for g in (12, 10) for n in ("Boden", "Brutraum", "Honigraum", "Deckel")]
    teile += [("10er / 12er Dadant", n) for n in ("Innendeckel", "Varroaschieber", "Varroaschieber Anflugbrett")]
    teile += [("Rähmchen", f"{raum} Rähmchen {art}") for raum in ("BR", "HR") for art in ("mit MW", "ausgebaut")]
    teile += [("Volk", "Bienen und Brut (geschätzt)")]
    for i, (gruppe, name) in enumerate(teile):
        ids[gruppe, name] = new_id()
        con.execute("INSERT INTO hive_parts(id,gruppe,name,kg,sortOrder,createdAt) VALUES(?,?,?,'',?,?)",
                    (ids[gruppe, name], gruppe, name, i, now_iso()))
    for g in (12, 10):
        dadant, beide, rahmen = f"{g}er Dadant", "10er / 12er Dadant", "Rähmchen"
        beute = [(dadant, "Boden", 1), (dadant, "Brutraum", 1), (beide, "Varroaschieber", 1),
                 (beide, "Varroaschieber Anflugbrett", 1), (beide, "Innendeckel", 1), (dadant, "Deckel", 1),
                 (rahmen, "BR Rähmchen ausgebaut", g), ("Volk", "Bienen und Brut (geschätzt)", 1)]
        je_hr = [(dadant, "Honigraum", 1), (rahmen, "HR Rähmchen ausgebaut", g)]
        als_text = lambda liste: json.dumps([{"teilId": ids[gr, n], "anzahl": z} for gr, n, z in liste])
        con.execute("INSERT INTO hive_setups(id,name,teile,hrTeile,createdAt) VALUES(?,?,?,?,?)",
                    (new_id(), dadant, als_text(beute), als_text(je_hr), now_iso()))


def _kg(v):
    """Zahl aus "12,5" oder 12.5, sonst None (leer, Text, NaN)."""
    try: zahl = float(str("" if v is None else v).strip().replace(",", "."))
    except ValueError: return None
    return zahl if abs(zahl) < 1e6 else None


def _liste(text):
    """JSON-Text -> Liste von Objekten. Kaputtes zaehlt als leer, damit eine Seite nie daran scheitert."""
    try: v = json.loads(text or "[]")
    except (TypeError, ValueError): return []
    return [x for x in v if isinstance(x, dict)] if isinstance(v, list) else []


def beuten_fehler(con, tabelle, werte):
    """Meldung, wenn Teil, Setup oder die Beute eines Volks so nicht gespeichert werden kann, sonst None."""
    if tabelle in ("hive_parts", "hive_setups") and "name" in werte and not str(werte["name"] or "").strip():
        return "Bitte einen Namen eingeben."
    if tabelle == "hive_parts" and str(werte.get("kg") or "").strip():
        kg = _kg(werte["kg"])
        if kg is None or not 0 <= kg <= BEUTE_MAX_KG: return f"Das Gewicht muss zwischen 0 und {BEUTE_MAX_KG} kg liegen."
    for feld in {"hive_setups": ("teile", "hrTeile"), "colonies": ("beuteTeile", "gewichtKorrekturen")}.get(tabelle, ()):
        if not werte.get(feld): continue
        try: liste = json.loads(werte[feld])
        except (TypeError, ValueError): liste = None
        if not isinstance(liste, list) or not all(isinstance(x, dict) for x in liste): return "Die Angaben zur Beute sind ungültig."
        for x in liste:
            if feld == "gewichtKorrekturen":
                kg = _kg(x.get("kg"))
                if not kg or abs(kg) > BEUTE_MAX_KG: return f"Eine Korrektur braucht ein Gewicht bis {BEUTE_MAX_KG} kg, mit Plus oder Minus."
                if not str(x.get("grund") or "").strip(): return "Bitte jede Korrektur begründen."
            elif not isinstance(x.get("teilId"), str) or type(x.get("anzahl")) is not int or not 1 <= x["anzahl"] <= BEUTE_MAX_ANZAHL:
                return f"Die Anzahl muss zwischen 1 und {BEUTE_MAX_ANZAHL} liegen."
    if tabelle == "colonies" and werte.get("setupId") and \
            not con.execute("SELECT 1 FROM hive_setups WHERE id=?", (werte["setupId"],)).fetchone():
        return "Dieses Standardsetup gibt es nicht mehr."
    return None


def teile_summe(liste, teile):
    """(kg, Namen der Teile ohne Gewicht). Geloeschte Teile zaehlen nicht."""
    summe, fehlt = 0.0, []
    for x in liste:
        teil = teile.get(x.get("teilId"))
        if not teil: continue
        kg = _kg(teil["kg"])
        if kg is None: fehlt.append(f"{teil['gruppe']}: {teil['name']}" if teil["gruppe"] else teil["name"])
        else: summe += kg * _ganzzahl(x.get("anzahl"))
    return summe, fehlt


def leergewicht(volk, teile, setups, stand=""):
    """Leergewicht eines Volks: Setup (oder die abweichenden Teile) plus Honigraeume, oder der Wert von
    Hand, jeweils plus Korrekturen. kg ist None, solange ein Gewicht fehlt: lieber keine Zahl als eine
    falsche. stand: nur Honigraeume zaehlen, die an diesem Tag (JJJJ-MM-TT) schon drauf waren."""
    setup = setups.get(volk["setupId"])
    hand = _kg(volk["leerGewicht"])
    if hand is not None and hand <= 0: hand = None
    korrekturen = _liste(volk["gewichtKorrekturen"])
    korrektur = sum(_kg(k.get("kg")) or 0 for k in korrekturen)
    hr = [h for h in _liste(volk["honigRaeume"]) if not stand or str(h.get("date") or "") <= stand]
    erg = {"kg": None, "quelle": "", "setup": setup["name"] if setup else "", "abweichend": bool(setup and volk["beuteTeile"]),
           "beute": None, "honigraum": None, "honigraeume": len(hr), "korrektur": round(korrektur, 3), "fehlt": []}
    if hand is not None:
        erg.update(quelle="hand", beute=hand)
        gesamt = hand
    elif setup:
        beute, fehlt = teile_summe(_liste(volk["beuteTeile"] or setup["teile"]), teile)
        je_hr, fehlt_hr = teile_summe(_liste(setup["hrTeile"]), teile) if hr else (0.0, [])
        fehlt += [f for f in fehlt_hr if f not in fehlt]
        erg.update(quelle="setup", fehlt=fehlt, beute=round(beute, 3), honigraum=round(je_hr * len(hr), 3))
        if fehlt: return erg
        gesamt = beute + je_hr * len(hr)
    else: return erg
    erg["kg"] = round(gesamt + korrektur, 2) if gesamt + korrektur > 0 else None
    return erg


def beuten_katalog(con):
    return ({t["id"]: t for t in rows(con, "SELECT * FROM hive_parts ORDER BY sortOrder,createdAt")},
            {x["id"]: x for x in rows(con, "SELECT * FROM hive_setups ORDER BY createdAt DESC,name")})


def beuten_uebersicht(con):
    """Alles fuer die Seite "Beuten & Gewichte": Teile, Setups mit Summen, Voelker mit Leergewicht und
    dem Vorrat aus der letzten Wiegung von Hand."""
    teile, setups = beuten_katalog(con)
    voelker = []
    for v in rows(con, "SELECT c.*,COALESCE(a.name,'') AS ort FROM colonies c LEFT JOIN apiaries a ON a.id=c.apiaryId "
                       "WHERE COALESCE(c.archived,0)=0 ORDER BY a.name,c.sortOrder,c.name"):
        ist, tag = _kg(v["currentWeight"]), (v["currentWeightDate"] or "")[:10]
        damals = leergewicht(v, teile, setups, tag)["kg"] if ist and ist > 0 else None
        voelker.append({"id": v["id"], "name": v["name"], "apiaryId": v["apiaryId"], "apiaryName": v["ort"],
                        "setupId": v["setupId"] if v["setupId"] in setups else "",
                        "beuteTeile": _liste(v["beuteTeile"]), "korrekturen": _liste(v["gewichtKorrekturen"]),
                        "leerGewicht": v["leerGewicht"] or "", "leer": leergewicht(v, teile, setups),
                        "vorrat": round(ist - damals, 1) if damals else None, "gewogen": tag})
    liste = []
    for x in setups.values():
        beute, hr = _liste(x["teile"]), _liste(x["hrTeile"])
        (kg, fehlt), (kg_hr, fehlt_hr) = teile_summe(beute, teile), teile_summe(hr, teile)
        liste.append({"id": x["id"], "name": x["name"], "teile": beute, "hrTeile": hr,
                      "kg": None if fehlt else round(kg, 2), "kgHr": None if fehlt_hr else round(kg_hr, 2),
                      "fehlt": fehlt + [f for f in fehlt_hr if f not in fehlt],
                      "voelker": sum(v["setupId"] == x["id"] for v in voelker)})
    vorgabe = con.execute("SELECT value FROM settings WHERE key='setupStandard'").fetchone()
    return {"teile": list(teile.values()), "setups": sorted(liste, key=lambda x: x["name"]), "voelker": voelker,
            "vorgabe": vorgabe["value"] if vorgabe and vorgabe["value"] in setups else ""}   # fuer neue Voelker (seit v3.0.02)


def beutenteil_loeschen(con, tid):
    """Teil samt seiner Verwendung in Setups und bei abweichenden Voelkern entfernen."""
    con.execute("DELETE FROM hive_parts WHERE id=?", (tid,))
    for tabelle, felder in (("hive_setups", ("teile", "hrTeile")), ("colonies", ("beuteTeile",))):
        for feld in felder:
            for z in con.execute(f"SELECT id,{feld} AS liste FROM {tabelle} WHERE {feld} LIKE ?", (f"%{tid}%",)).fetchall():
                con.execute(f"UPDATE {tabelle} SET {feld}=? WHERE id=?",
                            (json.dumps([x for x in _liste(z["liste"]) if x.get("teilId") != tid]), z["id"]))


def volk_lage(con, cid, zeitraeume):
    """Stand heute: laufende Tracht, Futterverbrauch, Reichweite und was eine Nachfrage wert ist."""
    jetzt = jetzt_ts()
    tage, auffaellig = bereinigte_tage(con, abschnitte(zeitraeume), zeitraeume, jetzt - LAGE_TAGE * 86400, jetzt + 2 * 86400)
    heute_iso = _tag(jetzt)
    tracht = next((t for t in trachten(tage, heute_iso) if t["laeuft"]), None)
    letzte = [t["diff"] for t in tage if t["diff"] is not None and _tage_zwischen(t["tag"], heute_iso) <= VERBRAUCH_TAGE]
    futter = {"verbrauch": None, "vorrat": None, "reichtBis": ""}
    if not tracht and len(letzte) >= VERBRAUCH_MIN_TAGE and sum(letzte) < 0:
        futter["verbrauch"] = round(-sum(letzte) / len(letzte), 3)
    z = con.execute("SELECT * FROM colonies WHERE id=?", (cid,)).fetchone()
    wert = leergewicht(z, *beuten_katalog(con)) if z else {"kg": None, "fehlt": []}
    leer = wert["kg"] or 0
    futter["leerGewicht"], futter["fehlt"] = leer or None, wert["fehlt"]
    aktuell = tage[-1] if tage and _tage_zwischen(tage[-1]["tag"], heute_iso) <= 2 else None
    if leer > 0 and aktuell:
        futter["vorrat"] = round(max(0, aktuell["gewicht"] - leer), 1)
        if futter["verbrauch"]:
            bis = min(3650, futter["vorrat"] / futter["verbrauch"])
            futter["reichtBis"] = _tag(jetzt + bis * 86400)
    texte, wichtig = [], []
    for a in auffaellig:
        alter, t = _tage_zwischen(a["tag"], heute_iso), datetime.fromtimestamp(a["ts"]).strftime("%d.%m. um %H:%M")
        menge = f"{abs(a['kg']):.1f}".replace(".", ",") + " kg " + ("weniger" if a["kg"] < 0 else "mehr")
        if a["art"] == "schwarm" and alter <= 7: wichtig.append(f"Schwarmverdacht: am {t} plötzlich {menge}, ohne Eintrag in der Stockkarte.")
        elif a["art"] == "sprung" and alter <= 14: texte.append(f"Am {t} plötzlich {menge}, ohne Eintrag in der Stockkarte. Was war da?")
    if futter["vorrat"] is not None and futter["vorrat"] < FUTTER_KNAPP_KG and not tracht:
        wichtig.append("Futter knapp: noch etwa " + f"{futter['vorrat']:.1f}".replace(".", ",") + " kg.")
    return {"tracht": tracht, "futter": futter, "hinweise": wichtig + texte, "wichtig": wichtig}


def saison_vergleich(con):
    """Alle Voelker nebeneinander, juengste Saison mit Messwerten."""
    je_volk = {}
    for z in rows(con, ZEITRAEUME_SQL + "ORDER BY p.fromTs DESC"): je_volk.setdefault(z["colonyId"], []).append(z)
    dieses = datetime.fromtimestamp(jetzt_ts()).year
    for jahr in (dieses, dieses - 1):
        erg = [{"id": cid, **auswertung_jahr(con, zr, jahr)["saison"]} for cid, zr in je_volk.items()]
        erg = [e for e in erg if e["tage"]]
        if erg: return {"jahr": jahr, "voelker": erg}
    return {"jahr": dieses, "voelker": []}


WAAGE_CSV_KOPF = ("Datum", "Volk", "Standort", "Königin Jahr", "Königin Nr.", "Waage", "Gewicht kg", "Außentemperatur °C",
                  "Temperatur Beute °C", "Luftfeuchte außen %", "Luftfeuchte Beute %", "Licht lux", "Akku V", "Solar V",
                  "Service", "Gewicht unkompensiert kg", "Aux1", "Aux2", "Aux3", "Unix-Zeit")
WAAGE_CSV_WERTE = ("weight", "tempOut", "tempHive", "humOut", "humHive", "light", "battery", "solar",
                   "service", "weightRaw", "aux1", "aux2", "aux3")


def waage_csv(con, teile, zeitraeume, namen, jahr):
    """Alle Messwerte eines Jahres mit Volk und Standort, fuer LibreOffice/Excel (Semikolon, Dezimalkomma)."""
    def text(v):
        v = str(v or "").replace('"', '""').replace("\r", " ").replace("\n", " ")
        # Text, der mit = + - @ beginnt, wuerde die Tabellenkalkulation als Formel ausfuehren
        return '"' + ("'" + v if v[:1] in "=+-@" and v else v) + '"'
    von, bis = (int(datetime(j, 1, 1).timestamp()) for j in (jahr, jahr + 1))
    zeitraeume = sorted(zeitraeume, key=lambda p: p["fromTs"])
    aus = [";".join(WAAGE_CSV_KOPF)]
    for z in (z for sid, a, b in teile for z in con.execute(
            "SELECT * FROM scale_readings WHERE scaleId=? AND ts>=? AND ts<? ORDER BY ts", (sid, max(a, von), min(b, bis)))):
        dran = [p for p in zeitraeume if p["fromTs"] <= z["ts"] and (not p["toTs"] or z["ts"] < p["toTs"])]
        aus.append(";".join(
            [datetime.fromtimestamp(z["ts"]).strftime("%d.%m.%Y %H:%M")]
            + [text(" / ".join(dict.fromkeys(str(p[k] or "") for p in dran))) for k in ("colonyName", "apiaryName", "queenYear", "queenNr")]
            + [text(namen.get(z["scaleId"]))]
            + ["" if z[k] is None else f"{z[k]:g}".replace(".", ",") if abs(z[k]) < 1000 else f"{z[k]:.3f}".replace(".", ",")
               for k in WAAGE_CSV_WERTE] + [str(z["ts"])]))
    return ("\ufeff" + "\r\n".join(aus) + "\r\n").encode()


BLOCK_ERINNERUNG = "🧪 Blockbehandlung fällig"  # wie OXAL_BLOCK_REMINDER_MARKER in app.js


def block_erinnerung_trennen(r, cid):
    """Trennt ein Volk aus einer Blockbehandlungs-Erinnerung (eine Zeile je Volk, Zuordnung
    ueber autoRefs). Liefert (uebrige Zeilen, uebrige Refs, Zeilen des Volks, Refs des Volks)."""
    try: refs=json.loads(r["autoRefs"] or "[]")
    except ValueError: refs=[]
    zeilen=(r["text"] or "").split("\n"); bleiben=[]; eigene=[]; eigene_refs=[]
    for ref in refs:
        if not isinstance(ref,dict) or ref.get("colonyId")!=cid: bleiben.append(ref); continue
        eigene_refs.append(ref)
        # auch mit von Hand ergaenztem Text dahinter ("... (erst abends)"), siehe blockZeilenNr() in app.js
        zeile=f"• {ref.get('name')}: Stufe {ref.get('stage')}"
        treffer=[z for z in zeilen if z.strip()==zeile] or \
                [z for z in zeilen if re.match(re.escape(zeile)+r"(?!\d)",z.strip())]
        if treffer: zeilen.remove(treffer[0]); eigene.append(treffer[0])
    return zeilen,bleiben,eigene,eigene_refs


def _hat_voelker(zeilen): return any(z.strip().startswith("•") for z in zeilen)


def block_erinnerungen_bereinigen(con, cid):
    """Nimmt ein geloeschtes/archiviertes Volk aus den automatischen Blockbehandlungs-
    Erinnerungen. Ist danach kein Volk mehr uebrig, faellt die ganze Erinnerung weg."""
    for r in con.execute("SELECT id,text,autoRefs FROM reminders WHERE autoRefs LIKE ?",(f"%{cid}%",)).fetchall():
        zeilen,bleiben,_,eigene_refs=block_erinnerung_trennen(r,cid)
        if not eigene_refs: continue
        if _hat_voelker(zeilen):
            con.execute("UPDATE reminders SET text=?,autoRefs=? WHERE id=?",("\n".join(zeilen),json.dumps(bleiben),r["id"]))
        else:
            con.execute("DELETE FROM reminders WHERE id=?",(r["id"],))


def block_erinnerungen_umziehen(con, cid, ziel):
    """Volk ist an den Standort `ziel` umgezogen: Seine Zeile wandert in die Erinnerung mit
    demselben Faelligkeitstag dort. Gibt es keine, zieht die Erinnerung um bzw. es entsteht eine neue."""
    ort=con.execute("SELECT name FROM apiaries WHERE id=?",(ziel,)).fetchone()["name"]
    for r in con.execute("SELECT * FROM reminders WHERE autoRefs LIKE ?",(f"%{cid}%",)).fetchall():
        if (r["apiaryId"] or "") in ("",ziel): continue  # von Hand auf "alle Standorte" gestellt / schon dort
        zeilen,bleiben,eigene,eigene_refs=block_erinnerung_trennen(r,cid)
        if not eigene: continue
        dort=next((x for x in con.execute("SELECT * FROM reminders WHERE apiaryId=? AND dueDate=?",(ziel,r["dueDate"])).fetchall()
                   if (x["text"] or "").startswith(BLOCK_ERINNERUNG)),None)
        rest=_hat_voelker(zeilen)
        if not dort and not rest:
            con.execute("UPDATE reminders SET apiaryId=?,apiaryName=? WHERE id=?",(ziel,ort,r["id"])); continue
        if dort:
            text=(dort["text"] or "").split("\n")
            nr=max((i for i,z in enumerate(text) if z.strip().startswith("•")),default=0)
            text[nr+1:nr+1]=eigene
            try: refs=json.loads(dort["autoRefs"] or "[]")
            except ValueError: refs=[]
            con.execute("UPDATE reminders SET text=?,autoRefs=? WHERE id=?",
                        ("\n".join(text),json.dumps(refs+eigene_refs),dort["id"]))
        else:
            zeile_einfuegen(con,"reminders",{**dict(r),"id":new_id(),"text":"\n".join([BLOCK_ERINNERUNG]+eigene),
                                             "autoRefs":json.dumps(eigene_refs),"apiaryId":ziel,"apiaryName":ort})
        if rest:
            con.execute("UPDATE reminders SET text=?,autoRefs=? WHERE id=?",("\n".join(zeilen),json.dumps(bleiben),r["id"]))
        else:
            con.execute("DELETE FROM reminders WHERE id=?",(r["id"],))


def name_schluessel(name):
    """Sortierschluessel wie A–Z in der App: "Volk 9" vor "Volk 10", Gross/klein und Umlaute egal."""
    glatt=(name or "").strip().lower().translate(str.maketrans({"ä":"a","ö":"o","ü":"u","ß":"ss"}))
    return [int(t) if i%2 else t for i,t in enumerate(re.split(r"([0-9]+)",glatt))]


def volk_einsortieren(con, cid):
    """Neues, umgezogenes oder zurueckgeholtes Volk: Platz in der Voelkerliste hinter dem Volk,
    das dem Namen nach davor kommt. Wurde am Standort noch nie sortiert (alle Nummern gleich),
    bleibt es dabei - dann gilt ohnehin der Name."""
    v=con.execute("SELECT name,apiaryId FROM colonies WHERE id=?",(cid,)).fetchone()
    andere=con.execute("SELECT id,name,sortOrder FROM colonies WHERE apiaryId=? AND archived=0 AND id<>? "
                       "ORDER BY sortOrder,name",(v["apiaryId"],cid)).fetchall()
    nummern={a["sortOrder"] or 0 for a in andere}
    if len(nummern)<2:
        con.execute("UPDATE colonies SET sortOrder=? WHERE id=?",(max(nummern,default=0),cid)); return
    neu=name_schluessel(v["name"])
    davor=[(k,i) for i,k in enumerate(name_schluessel(a["name"]) for a in andere) if k<=neu]
    reihe=[a["id"] for a in andere]
    reihe.insert(max(davor)[1]+1 if davor else 0,cid)
    for i,x in enumerate(reihe): con.execute("UPDATE colonies SET sortOrder=? WHERE id=?",(i,x))


def futtermengen_merken(con, cid):
    """Vor dem Loeschen eines Volks: gefuetterte Liter je Jahr und Futterart aufheben.
    Liest Jahr und Menge wie futterNachJahr() in app.js."""
    summen={}
    for r in con.execute("SELECT date,obs_extra FROM entries WHERE colonyId=?",(cid,)).fetchall():
        try: extra=json.loads(r["obs_extra"] or "{}")
        except ValueError: continue
        if not isinstance(extra,dict) or not extra.get("fuetterType"): continue
        jahr=re.match(r"[0-9]{4}",r["date"] or "")
        menge=re.match(r"\s*([+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+))",str(extra.get("fuetterMenge") or ""))
        if not jahr or not menge: continue
        schluessel=(int(jahr.group()),str(extra["fuetterType"]))
        summen[schluessel]=summen.get(schluessel,0)+float(menge.group(1))
    for (jahr,typ),liter in summen.items():
        if liter:
            zeile_einfuegen(con,"feeding_deleted",{"id":new_id(),"year":jahr,"fuetterType":typ,
                                                   "liter":round(liter,3),"createdAt":now_iso()})


def delete_colony_cascade(con, cid):
    block_erinnerungen_bereinigen(con, cid)
    futtermengen_merken(con, cid)
    eingriffe_merken(con, cid)
    ids=[]
    for e in con.execute("SELECT photos,photoIds FROM entries WHERE colonyId=?",(cid,)).fetchall():
        ids+=photo_ids(entry_photos(e))
    con.execute("DELETE FROM entries WHERE colonyId=?",(cid,))
    con.execute("DELETE FROM colonies WHERE id=?",(cid,))
    delete_photos(con, ids)



# Ueber Mobilfunk/VPN zaehlt die Uebertragung: app.js schrumpft auf rund ein Viertel.
GZIP_AB_BYTES = 1400
GZIP_ENDUNGEN = (".js", ".css", ".html", ".json", ".svg")
_statisch_cache = {}   # Pfad -> (Aenderungszeit, Groesse, Daten, gepackt oder None)


def statische_datei(full):
    """(Daten, gepackte Daten oder None, ETag) - gepackt wird je Dateistand nur einmal."""
    st = os.stat(full)
    treffer = _statisch_cache.get(full)
    if not treffer or treffer[:2] != (st.st_mtime_ns, st.st_size):
        with open(full, "rb") as f: daten = f.read()
        gepackt = gzip.compress(daten, 6) if full.endswith(GZIP_ENDUNGEN) and len(daten) > GZIP_AB_BYTES else None
        treffer = _statisch_cache[full] = (st.st_mtime_ns, st.st_size, daten, gepackt)
    return treffer[2], treffer[3], f'W/"{st.st_mtime_ns:x}-{st.st_size:x}"'


class Handler(BaseHTTPRequestHandler):
    server_version = "BeeTown"
    # Sekunden ohne Datenfluss, nach denen eine haengende Verbindung (Handy im
    # Funkloch) geschlossen wird - vorher blieb ihr Thread fuer immer stehen.
    timeout = 300

    def _mit_gzip(self):
        return "gzip" in (self.headers.get("Accept-Encoding") or "").lower()

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        gepackt = len(body) > GZIP_AB_BYTES and self._mit_gzip()
        if gepackt: body = gzip.compress(body, 5)
        self.send_response(code)
        self.send_header("Content-Type","application/json; charset=utf-8")
        if gepackt: self.send_header("Content-Encoding","gzip")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers(); self.wfile.write(body)

    def _bytes(self, data, ct, code=200, cache=False, etag=None):
        self.send_response(code)
        self.send_header("Content-Type",ct)
        self.send_header("Content-Length",str(len(data)))
        if cache: self.send_header("Cache-Control","public,max-age=31536000,immutable")
        if etag: self.send_header("ETag",etag); self.send_header("Cache-Control","no-cache")
        self.end_headers(); self.wfile.write(data)

    def _err(self, code, msg): self._json({"error":msg}, code)

    def send_response(self, code, message=None):
        self._antwort_begonnen=True
        super().send_response(code, message)

    def _api(self, fn, path):
        """Ruft einen API-Handler auf und macht aus einer Ausnahme eine saubere
        JSON-Fehlerantwort. Vorher brach der Server bei z.B. int("") einfach die
        Verbindung ab, und die App meldete "Server nicht erreichbar - VPN?"."""
        self._antwort_begonnen=False
        try:
            return fn(path)
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as e:
            traceback.print_exc(file=sys.stderr)
            if self._antwort_begonnen: return
            if isinstance(e,(ValueError,TypeError,KeyError)):
                return self._err(400, f"Ungültige Eingabe ({type(e).__name__}: {e})")
            return self._err(500, f"Interner Serverfehler ({type(e).__name__}) – Details im Journal")

    def _rjson(self):
        n=int(self.headers.get("Content-Length",0))
        return json.loads(self.rfile.read(n).decode()) if n>0 else {}

    def _ablehnen(self, code, msg):
        """Fehler senden, ohne den Body zu verwenden. Er wird danach verworfen (nicht
        gespeichert): Schliesst der Server die Verbindung, solange der Browser noch
        sendet, kommt dort nur "Verbindung abgebrochen" statt der Meldung an."""
        self.close_connection=True
        self._err(code,msg)
        try:
            self.wfile.flush()
            rest=min(int(self.headers.get("Content-Length",0) or 0), ABLEHNEN_LESEN_MAX)
            self.connection.settimeout(10)
            while rest>0:
                teil=self.rfile.read(min(rest,1<<16))
                if not teil: break
                rest-=len(teil)
        except (OSError,ValueError): pass

    def _upload_zu_gross(self, grenze):
        """True (und 413 gesendet), wenn der Upload groesser als `grenze` ist."""
        if int(self.headers.get("Content-Length",0) or 0) <= grenze: return False
        self._ablehnen(413, f"Datei zu groß (höchstens {grenze // (1024*1024)} MB)")
        return True

    def _rraw(self):
        n=int(self.headers.get("Content-Length",0))
        return self.rfile.read(n) if n>0 else b""

    def _abgebrochen(self, data):
        """Verbindung mitten im Upload getrennt? Dann ablehnen statt eine halbe Datei zu speichern."""
        if len(data)==int(self.headers.get("Content-Length",0)): return False
        self._err(400,"Upload abgebrochen"); return True

    def _rform(self):
        """Wie _rjson(), aber fuer normale HTML-<form>-POSTs (Login/
        Ersteinrichtung/Reset) - die schicken application/x-www-form-urlencoded,
        kein JSON."""
        from urllib.parse import parse_qs
        try: n=int(self.headers.get("Content-Length",0))
        except ValueError: n=0
        if n<=0 or n>FORM_MAX_BYTES: return {}
        try:
            rohdaten=self.rfile.read(n).decode()
            return {k:v[0] for k,v in parse_qs(rohdaten).items()}
        except (UnicodeDecodeError, ValueError):
            return {}

    def _html(self, text, code=200, kopf=()):
        body=text.encode()
        self.send_response(code)
        self.send_header("Content-Type","text/html; charset=utf-8")
        for name,wert in kopf: self.send_header(name,wert)
        self.send_header("Content-Length",str(len(body)))
        self.end_headers(); self.wfile.write(body)

    def _redirect(self, ziel):
        self.send_response(302)
        self.send_header("Location", ziel)
        self.send_header("Content-Length","0")
        self.end_headers()

    def _zugang_pruefen(self):
        """None = Ersteinrichtung noetig, True = eingeloggt/kein Schutz, False = Login noetig."""
        if ZUGANG_DEAKTIVIERT or zugang_per_einstellung_deaktiviert():
            return True
        if not zugang_eingerichtet():
            return None
        return zugang_cookie_gueltig(self.headers.get("Cookie"))

    def _setze_zugang_cookie_und_redirect(self, ziel):
        wert=_zugang_cookie_sollwert()
        self.send_response(302)
        self.send_header("Location", ziel)
        self.send_header("Set-Cookie",
            f"{ZUGANG_COOKIE_NAME}={wert}; Max-Age={ZUGANG_COOKIE_MAX_AGE}; Path=/; HttpOnly; SameSite=Lax")
        self.send_header("Content-Length","0")
        self.end_headers()

    def _post_einrichten(self):
        if zugang_eingerichtet(): return self._redirect("/")
        form=self._rform()
        passwort=form.get("passwort","")
        if passwort!=form.get("passwort2",""):
            return self._html(_seite_einrichten("Die beiden Passwörter stimmen nicht überein."))
        try:
            setze_zugang_passwort(passwort)
        except ValueError as e:
            return self._html(_seite_einrichten(str(e)))
        self._setze_zugang_cookie_und_redirect("/")

    def _post_login(self):
        if not zugang_eingerichtet(): return self._redirect("/einrichten")
        form=self._rform()
        schluessel=login_schluessel(self.client_address[0], self.headers.get("X-Forwarded-For"))
        rest=max(login_gesperrt_noch(k) for k,_ in schluessel)
        if rest:
            # Waehrend der Sperre wird das Passwort gar nicht erst geprueft -
            # sonst liesse sich trotz Sperre weiter durchprobieren.
            return self._html(_seite_login(_sperr_text(rest)), 429)
        if not pruefe_zugang_passwort(form.get("passwort","")):
            time.sleep(0.3)
            rest=max([login_fehlversuch(k,grenze) for k,grenze in schluessel])
            return self._html(_seite_login(_sperr_text(rest) if rest else "Falsches Passwort."),
                              429 if rest else 200)
        login_erfolg(schluessel[0][0])
        self._setze_zugang_cookie_und_redirect("/")

    def _post_zuruecksetzen(self):
        if not zugang_eingerichtet(): return self._redirect("/einrichten")
        if not zugang_reset_moeglich(): return self._redirect("/login")
        form=self._rform()
        passwort=form.get("passwort","")
        if passwort!=form.get("passwort2",""):
            return self._html(_seite_zuruecksetzen("Die beiden Passwörter stimmen nicht überein."))
        try:
            setze_zugang_passwort(passwort)
        except ValueError as e:
            return self._html(_seite_zuruecksetzen(str(e)))
        self._setze_zugang_cookie_und_redirect("/")

    def do_HEAD(self):
        if self.path == "/api/logo":
            if os.path.isfile(LOGO_PATH):
                self.send_response(200)
                self.send_header("Content-Type","image/jpeg")
                self.end_headers()
            else:
                self.send_response(404)
                self.end_headers()
        else:
            self.send_response(404)
            self.end_headers()

    def do_GET(self):
        p=self.path.split("?",1)[0]
        # styles.css muss auch ohne Zugangs-Cookie erreichbar sein, sonst
        # liesse sich die Login-/Ersteinrichtungs-Seite selbst nicht stylen.
        if p=="/styles.css": return self.serve_static(p)
        # Service-Worker, Manifest und Icons enthalten keine Daten. Ohne Login
        # erreichbar, damit eine installierte PWA sich auch nach abgelaufenem
        # Cookie aktualisieren kann (ein Service-Worker-Skript darf nicht auf
        # /login umgeleitet werden, sonst schlaegt jedes SW-Update fehl).
        if p in ("/sw.js","/manifest.json","/icon-192.png","/icon-512.png"): return self.serve_static(p)
        if p.startswith("/api/abfueller/"): return self._api(self.abfueller, p)
        if p.startswith("/druck/"): return self._druckseite(p[len("/druck/"):])
        zugang=self._zugang_pruefen()
        if p=="/einrichten":
            if zugang_eingerichtet(): return self._redirect("/")
            return self._html(_seite_einrichten())
        if p=="/login":
            if zugang is None: return self._redirect("/einrichten")
            if zugang is True: return self._redirect("/")
            return self._html(_seite_login())
        if p=="/zuruecksetzen":
            if not zugang_eingerichtet(): return self._redirect("/einrichten")
            if not zugang_reset_moeglich(): return self._redirect("/login")
            return self._html(_seite_zuruecksetzen())
        # API-Abfragen ohne Login bekommen 401 statt einer Umleitung: fetch()
        # wuerde der Umleitung folgen und die Login-Seite als "Daten" erhalten,
        # die App erkennt am 401, dass sie zur Anmeldung wechseln muss.
        if p.startswith("/api/") and zugang is not True: return self._err(401,"Nicht angemeldet")
        if zugang is None: return self._redirect("/einrichten")
        if zugang is False: return self._redirect("/login")
        if p.startswith("/api/"): return self._api(self.api_get, p)
        self.serve_static(p)

    def do_POST(self):
        p=self.path.split("?",1)[0]
        if p=="/einrichten": return self._post_einrichten()
        if p=="/login": return self._post_login()
        if p=="/zuruecksetzen": return self._post_zuruecksetzen()
        if p.startswith("/api/abfueller/"): return self._api(self.abfueller, p)
        zugang=self._zugang_pruefen()
        if zugang is None: return self._redirect("/einrichten")
        if zugang is False: return self._ablehnen(403,"Nicht angemeldet")
        if p.startswith("/api/"): return self._api(self.api_post, p)
        self._err(404,"Not found")

    def do_PUT(self):
        zugang=self._zugang_pruefen()
        if zugang is not True: return self._ablehnen(403,"Nicht angemeldet")
        if self.path.startswith("/api/"): return self._api(self.api_put, self.path)
        self._err(404,"Not found")

    def do_DELETE(self):
        zugang=self._zugang_pruefen()
        if zugang is not True: return self._ablehnen(403,"Nicht angemeldet")
        if self.path.startswith("/api/"): return self._api(self.api_delete, self.path)
        self._err(404,"Not found")

    def _druckseite(self, schluessel):
        html=druckseite_holen(schluessel)
        kopf=[("Cache-Control","no-store"),("Referrer-Policy","no-referrer"),
              ("Content-Security-Policy","default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:")]
        if html is None:
            return self._html('<!DOCTYPE html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
                              '<title>Abgelaufen</title><p style="font:18px Arial;margin:2em">Dieser Druck-Link ist abgelaufen. '
                              'Bitte in BeeTown noch einmal auf „Drucken“ tippen.</p></html>',404,kopf)
        self._html(html,200,kopf)

    def abfueller(self, path):
        """Schnittstelle fuer den Honigabfueller, eigener Schluessel statt Login."""
        if self.command=="POST" and int(self.headers.get("Content-Length",0) or 0)>ABFUELLER_MAX_BYTES:
            return self._ablehnen(413,"Zu groß")
        con=db()
        try:
            if not abfueller_schluessel_ok(con, self.headers.get("X-Abfueller-Key") or ""):
                return self._ablehnen(403,"Schlüssel ungültig")
            _abfueller_zuletzt.update(zeit=now_iso(), version=(self.headers.get("X-Abfueller-Version") or "")[:20])
            if self.command=="GET" and path=="/api/abfueller/eimer":
                # Eine Zeile je Los: Eimer-Kennung <Tab> Sorte. Einfach zu lesen fuer den ESP32.
                # Nur heute angelegte oder fuer heute freigegebene Eimer ("Heute abfuellen").
                zeilen=[f"{r['lot']}\t{r['honeyType'] or ''}\n" for r in con.execute(
                    "SELECT lot,honeyType FROM honey_lots WHERE status='active' AND lot<>'' AND fillDay=? "
                    "ORDER BY date DESC,createdAt DESC LIMIT ?",(heute(),ABFUELLER_MAX_LOSE))]
                return self._bytes("".join(zeilen).encode(),"text/plain; charset=utf-8")
            if self.command=="POST" and path=="/api/abfueller/glas":
                with _abfueller_lock: self._glas_speichern(con, self._rjson())
                return self._json({"ok":True})
            self._ablehnen(404,"Not found")
        finally: con.close()

    def _glas_speichern(self, con, g):
        """Ein Glas vom Abfueller. Kennung = Einschaltvorgang + laufende Nummer, damit ein
        doppelt gesendetes Glas (Antwort verloren) nur einmal zaehlt. Unbrauchbare Einzelwerte
        werden zu 0 oder leer: Ein abgelehntes Glas wuerde alle weiteren blockieren."""
        start,nr=_ganzzahl(g.get("start")),_ganzzahl(g.get("nr"))
        rid=f"g{start:x}-{nr}"
        if con.execute("SELECT 1 FROM honey_fillings WHERE id=?",(rid,)).fetchone(): return
        def text(k,laenge):
            try: return los_text(g.get(k),laenge,k)
            except ValueError: return ""
        lot,sorte=text("los",LOS_MAX_BYTES),text("sorte",SORTE_MAX_BYTES)
        zeit=str(g.get("zeit") or "")
        if not re.match(r"^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$",zeit): zeit=""
        # Nachgefuelltes Glas: das alte Gewicht faellt weg, eine Umbuchung bleibt erhalten
        ersetzt=_ganzzahl(g.get("ersetzt"))
        if ersetzt:
            alt=con.execute("SELECT lot,honeyType FROM honey_fillings WHERE id=?",(f"g{start:x}-{ersetzt}",)).fetchone()
            if alt:
                lot,sorte=alt["lot"],alt["honeyType"]
                con.execute("DELETE FROM honey_fillings WHERE id=?",(f"g{start:x}-{ersetzt}",))
        jetzt=now_iso()
        if not con.execute("SELECT 1 FROM honey_lots WHERE lot=?",(lot,)).fetchone():
            # am Geraet von Hand eingetippt: Los anlegen, damit kein Glas unsichtbar bleibt
            zeile_einfuegen(con,"honey_lots",{"id":new_id(),"lot":lot,"honeyType":sorte,"date":zeit[:10],
                "amountKg":0,"buckets":1,"notes":"","status":"active","createdAt":jetzt,"fillDay":heute()})
        zeile_einfuegen(con,"honey_fillings",{"id":rid,"lot":lot,"honeyType":sorte,"date":zeit,"nr":nr,
            "targetG":_ganzzahl(g.get("soll")),"weightG":_ganzzahl(g.get("ist")),"glass":str(g.get("glas") or "")[:20],
            "durationS":_ganzzahl(g.get("dauer")),
            "notes":"vor dem Nachtropfen weggenommen" if g.get("vorzeitig") else "","createdAt":jetzt})
        con.commit()

    def _los_pruefen(self, con, werte, rid=None):
        """Eimer-Kennung und Sorte saeubern. Fehlertext, wenn es die Kennung schon gibt."""
        if "honeyType" in werte: werte["honeyType"]=los_text(werte["honeyType"],SORTE_MAX_BYTES,"Sorte")
        if "lot" not in werte: return None
        werte["lot"]=los_text(werte["lot"],LOS_MAX_BYTES,"Eimer-Kennung")
        if not werte["lot"]: return "Bitte eine Eimer-Kennung eintragen"
        if con.execute("SELECT 1 FROM honey_lots WHERE lot=? AND id<>?",(werte["lot"],rid or "")).fetchone():
            return f"Die Eimer-Kennung „{werte['lot']}“ gibt es schon. Beim vorhandenen Eimer „Heute abfüllen“ antippen, dann zeigt ihn der Abfüller."
        return None

    def serve_static(self, path):
        if path in ("/",""): path="/index.html"
        rel=path.lstrip("/")
        basis=os.path.abspath(STATIC_DIR)
        full=os.path.abspath(os.path.join(basis,rel))
        # commonpath statt startswith: "/opt/imkerei/static2" beginnt auch mit ".../static"
        if os.path.commonpath([full,basis])!=basis or not os.path.isfile(full):
            return self._err(404,"Not found")
        ct=mimetypes.guess_type(full)[0] or "application/octet-stream"
        daten,gepackt,etag=statische_datei(full)
        # no-cache = zwischenspeichern erlaubt, aber jedes Mal nachfragen (304 ohne Inhalt)
        if self.headers.get("If-None-Match")==etag:
            self.send_response(304)
            self.send_header("ETag",etag); self.send_header("Cache-Control","no-cache")
            return self.end_headers()
        gepackt=gepackt if self._mit_gzip() else None
        self.send_response(200)
        self.send_header("Content-Type",ct)
        self.send_header("ETag",etag)
        self.send_header("Cache-Control","no-cache")
        self.send_header("Vary","Accept-Encoding")
        if gepackt: self.send_header("Content-Encoding","gzip")
        self.send_header("Content-Length",str(len(gepackt or daten)))
        self.end_headers(); self.wfile.write(gepackt or daten)

    def api_get(self, path):
        if path=="/api/systemupdate":
            # Status des naechtlichen Systemupdate-Checks (setup/imkerei-systemneustart.py,
            # laeuft als root und schreibt die Datei - der Dienst liest nur). Nur auf
            # einem Raspberry Pi relevant; "honigbox": HonigBox auf derselben Box
            # steuert dann den Neustart.
            status={}
            try:
                with open(SYSTEMUPDATE_STATUS_PATH) as f:
                    status=json.load(f)
            except Exception:
                pass
            return self._json({"pi":_is_raspberry_pi(),
                               "honigbox":os.path.exists("/opt/honigbox/systemneustart.py"),
                               "status":status})
        if path=="/api/platform":
            is_pi=_is_raspberry_pi()
            has_setup_portal=os.path.isdir(PI_MARKER_DIR)
            # Update-Check laeuft auf Pi UND Linux-Server gleichermassen
            # (setup/install.sh richtet das Setup-Portal fuer beide ein) -
            # daher an has_setup_portal haengen, nicht an is_pi, sonst wuerde
            # das Update-Badge auf einem Linux-Server nie erscheinen.
            update_available=False
            latest_version=None
            latest_version_notes=None
            auto_updated_version=None
            if has_setup_portal:
                try:
                    with open(UPDATE_CHECK_STATE_PATH) as f:
                        state=json.load(f)
                    update_available=bool(state.get("update_available"))
                    latest_version=state.get("latest")
                    latest_version_notes=state.get("notes")
                    auto_updated_version=state.get("auto_updated_version")
                except Exception:
                    pass
            # USB-Backup-Sorge ist Pi-spezifisch (SD-Karte als Single Point
            # of Failure) - auf einem Linux-Server kein Thema.
            usb_backup_missing=is_pi and not os.path.ismount(USB_MOUNT)
            con=db()
            try:
                recent_backup=has_recent_backup(con)
                last_backup=last_backup_at(con)
            finally:
                con.close()
            return self._json({
                "pi": is_pi,
                "setupPortal": has_setup_portal,
                "updateAvailable": update_available,
                "latestVersion": latest_version,
                "latestVersionNotes": latest_version_notes,
                "autoUpdatedVersion": auto_updated_version,
                "usbBackupMissing": usb_backup_missing,
                "recentBackup": recent_backup,
                "lastBackupAt": last_backup.isoformat() if last_backup else None,
                "landingPort": landing_port(),
                "lanIp": eigene_adresse(),
            })
        if path=="/api/logo":
            if not os.path.isfile(LOGO_PATH): return self._err(404,"Kein Logo")
            st=os.stat(LOGO_PATH); etag=f'W/"{st.st_mtime_ns:x}-{st.st_size:x}"'
            if self.headers.get("If-None-Match")==etag:
                self.send_response(304)
                self.send_header("ETag",etag); self.send_header("Cache-Control","no-cache")
                return self.end_headers()
            with open(LOGO_PATH,"rb") as f: data=f.read()
            return self._bytes(data,"image/jpeg",etag=etag)
        from urllib.parse import urlparse, parse_qs
        q=parse_qs(urlparse(self.path).query); con=db()
        try:
            if path=="/api/apiaries":
                return self._json(rows(con,"SELECT * FROM apiaries ORDER BY name"))
            if path=="/api/colonies":
                if (q.get("alle") or [""])[0]=="1":
                    # alle aktiven Voelker aller Standorte in einem Abruf
                    return self._json(rows(con,"""
                        SELECT c.*,a.name AS apiaryName FROM colonies c JOIN apiaries a ON a.id=c.apiaryId
                        WHERE c.archived=0 ORDER BY a.name,c.sortOrder,c.name"""))
                aid=(q.get("apiaryId") or [""])[0]
                return self._json(rows(con,
                    "SELECT * FROM colonies WHERE apiaryId=? AND archived=0 ORDER BY sortOrder,name",(aid,)))
            if path=="/api/archive":
                return self._json(rows(con,"""
                    SELECT c.*,a.name AS apiaryName FROM colonies c
                    LEFT JOIN apiaries a ON a.id=c.apiaryId
                    WHERE c.archived=1 ORDER BY c.archivedAt DESC,c.name"""))
            if path=="/api/entries":
                cid=(q.get("colonyId") or [""])[0]
                return self._json([parse_entry(r) for r in
                    con.execute("SELECT * FROM entries WHERE colonyId=? ORDER BY date DESC, createdAt DESC",(cid,)).fetchall()])
            if path=="/api/entries/uebersicht":
                # je Volk: Anzahl Eintraege, Datum, Beobachtungen und Schwarmstimmung des neuesten
                erg={}
                for e in con.execute("""
                        SELECT colonyId,date,obs,obs_extra,anzahl FROM (
                          SELECT colonyId,date,obs,obs_extra,COUNT(*) OVER (PARTITION BY colonyId) AS anzahl,
                                 ROW_NUMBER() OVER (PARTITION BY colonyId ORDER BY date DESC,createdAt DESC) AS nr
                          FROM entries) WHERE nr=1"""):
                    try: obs=json.loads(e["obs"] or "[]")
                    except ValueError: obs=[]
                    try: stimmung=json.loads(e["obs_extra"] or "{}").get("swarmMood") or ""
                    except (ValueError,AttributeError): stimmung=""
                    erg[e["colonyId"] or ""]={"anzahl":e["anzahl"],"datum":e["date"],"obs":obs,"swarmMood":stimmung}
                return self._json(erg)
            if path=="/api/entries/varroa":
                rs=con.execute("""
                    SELECT e.*, c.name AS colonyName, c.apiaryId AS apiaryId, a.name AS apiaryName
                    FROM entries e
                    JOIN colonies c ON c.id = e.colonyId
                    LEFT JOIN apiaries a ON a.id = c.apiaryId
                    WHERE e.varroaCount IS NOT NULL AND e.varroaCount != ''
                    ORDER BY e.date DESC, e.createdAt DESC
                """).fetchall()
                return self._json([parse_entry(r) for r in rs])
            if path=="/api/entries/all":
                rs=con.execute("""
                    SELECT e.*, c.name AS colonyName, c.apiaryId AS apiaryId, a.name AS apiaryName
                    FROM entries e
                    JOIN colonies c ON c.id = e.colonyId
                    LEFT JOIN apiaries a ON a.id = c.apiaryId
                    ORDER BY e.date DESC, e.createdAt DESC
                """).fetchall()
                return self._json([parse_entry(r) for r in rs])
            if path=="/api/entries/latest":
                try:
                    limit=int((q.get("limit") or ["90"])[0])
                except ValueError:
                    limit=90
                if limit<=0: limit=90
                rs=con.execute("""
                    SELECT e.*, c.name AS colonyName, c.apiaryId AS apiaryId, a.name AS apiaryName
                    FROM entries e
                    JOIN colonies c ON c.id = e.colonyId
                    LEFT JOIN apiaries a ON a.id = c.apiaryId
                    WHERE c.archived = 0
                    ORDER BY e.date DESC, e.createdAt DESC
                    LIMIT ?
                """,(limit,)).fetchall()
                return self._json([parse_entry(r) for r in rs])
            if path=="/api/feeding_deleted":
                return self._json(rows(con,"SELECT year,fuetterType,SUM(liter) AS liter FROM feeding_deleted GROUP BY year,fuetterType"))
            if path=="/api/scales":
                return self._json(rows(con,"SELECT * FROM scales WHERE COALESCE(deletedAt,'')='' ORDER BY name"))
            if path=="/api/waagen": return self._json(waagen_uebersicht(con))
            if path=="/api/waagen_hinweise": return self._json(startseite_hinweise(con))
            if path=="/api/waagen_vergleich": return self._json(saison_vergleich(con))
            if path=="/api/waagen_archiv":
                jahr=(q.get("jahr") or [""])[0]
                if jahr and not (jahr.isdecimal() and 2020<=int(jahr)<=2100): return self._err(400,"Ungültiges Jahr")
                return self._json(waagen_archiv(con,int(jahr) if jahr else None))
            if path=="/api/waagen_voelker":
                try: tage=min(366,max(1,int((q.get("tage") or ["30"])[0])))
                except ValueError: return self._err(400,"Ungültiger Zeitraum")
                return self._json(voelker_uebersicht(con,tage))
            m=re.match(r"^/api/waagen(_voelker)?/([^/]+?)(/export\.csv|/auswertung)?$",path)
            if m:
                rid=m.group(2)
                zeitraeume=rows(con,ZEITRAEUME_SQL+f"WHERE p.{'colonyId' if m.group(1) else 'scaleId'}=? ORDER BY p.fromTs DESC",(rid,))
                namen={z["scaleId"]:z["scaleName"] for z in zeitraeume}
                if m.group(1):   # ein Volk, ueber alle seine Waagen
                    if not zeitraeume: return self._err(404,"Dieses Volk stand auf keiner Waage")
                    teile,titel=abschnitte(zeitraeume),zeitraeume[0]["colonyName"]
                else:
                    w=con.execute("SELECT * FROM scales WHERE id=?",(rid,)).fetchone()
                    if not w: return self._err(404,"Diese Waage gibt es nicht (mehr)")
                    if m.group(3)=="/auswertung": return self._err(404,"Die Auswertung gibt es nur je Volk")
                    teile,titel,namen=[(rid,0,IMMER)],w["name"] or "",{rid:w["name"]}
                try:
                    if m.group(3):
                        jahr=int((q.get("jahr") or [""])[0])
                        if not 2020<=jahr<=2100: raise ValueError
                    else:
                        von,bis=(int((q.get(k) or [""])[0]) for k in ("von","bis"))
                        if not 0<=von<bis<=4102444800: raise ValueError
                except ValueError: return self._err(400,"Ungültiger Zeitraum")
                if not m.group(3): return self._json({"name":titel,**reihe_details(con,teile,zeitraeume,von,bis)})
                if m.group(3)=="/auswertung": return self._json(auswertung_jahr(con,zeitraeume,jahr))
                daten=waage_csv(con,teile,zeitraeume,namen,jahr)
                name=re.sub(r"[^A-Za-z0-9_-]+","-",titel).strip("-") or "Messwerte"
                self.send_response(200)
                self.send_header("Content-Type","text/csv; charset=utf-8")
                self.send_header("Content-Disposition",f'attachment; filename="{name}-{jahr}.csv"')
                self.send_header("Content-Length",str(len(daten)))
                self.end_headers(); return self.wfile.write(daten)
            if path=="/api/beuten": return self._json(beuten_uebersicht(con))
            if path=="/api/trachten":
                return self._json(rows(con,"SELECT * FROM trachten ORDER BY name"))
            if path=="/api/settings":
                r=con.execute("SELECT key,value FROM settings").fetchall()
                return self._json({row[0]:row[1] for row in r})
            if path=="/api/reminders":
                return self._json([parse_reminder(r) for r in con.execute("SELECT * FROM reminders ORDER BY createdAt DESC").fetchall()])
            if path=="/api/honey_harvests":
                return self._json(rows(con,"SELECT * FROM honey_harvests ORDER BY year DESC, createdAt DESC"))
            if path=="/api/sirup_calc":
                return self._json(rows(con,"SELECT * FROM sirup_calc ORDER BY createdAt DESC LIMIT 20"))
            if path=="/api/honey_stir_batches":
                return self._json(rows(con,"SELECT * FROM honey_stir_batches ORDER BY seedDate DESC"))
            if path=="/api/honey_stir_entries":
                bid=(q.get("batchId") or [""])[0]
                rs=con.execute("SELECT * FROM honey_stir_entries WHERE batchId=? ORDER BY date DESC",(bid,)).fetchall()
                return self._json([parse_stir_entry(r) for r in rs])
            if path=="/api/honey_products":
                return self._json([parse_product(r) for r in con.execute("SELECT * FROM honey_products ORDER BY sortOrder,name").fetchall()])
            if path=="/api/honey_sales":
                rs=con.execute("SELECT * FROM honey_sales ORDER BY date DESC, createdAt DESC").fetchall()
                return self._json([parse_sale(r) for r in rs])
            if path=="/api/honey_costs":
                return self._json(rows(con,"SELECT * FROM honey_costs ORDER BY date DESC, createdAt DESC"))
            if path=="/api/honey_lots":
                return self._json(rows(con,"""
                    SELECT l.*,COUNT(f.id) AS glasses,COALESCE(SUM(f.weightG),0) AS filledG,
                           MIN(NULLIF(f.date,'')) AS firstFill,MAX(NULLIF(f.date,'')) AS lastFill
                    FROM honey_lots l LEFT JOIN honey_fillings f ON f.lot=l.lot
                    GROUP BY l.id ORDER BY l.date DESC,l.createdAt DESC"""))
            if path=="/api/honey_fillings":
                return self._json(rows(con,"SELECT * FROM honey_fillings WHERE lot=? ORDER BY date,createdAt,nr",
                                       ((q.get("lot") or [""])[0],)))
            if path in ("/api/etiketten.pdf","/api/etiketten_groesse"):
                zeilen=[(q.get(k) or [""])[0].strip() for k in ("z1","z2","z3")]
                if not all(zeilen) or max(map(len,zeilen))>60: return self._err(400,"Sorte, Ort und MHD angeben")
                try:
                    schrift_pt=float((q.get("pt") or [ETIKETT_PT])[0])
                    if path=="/api/etiketten_groesse":
                        groessen=[etikett_groesse(z,schrift_pt)[2] for z in zeilen]
                        return self._json([{"text":z,"pt":g,"xMm":g*25.4/72*ETIKETT_X_HOEHE} for z,g in zip(zeilen,groessen)])
                    pdf=etiketten_pdf(zeilen,*(float((q.get(k) or ["0"])[0]) for k in ("rechts","runter")),schrift_pt)
                except ValueError as e: return self._err(400,str(e))
                self.send_response(200)
                self.send_header("Content-Type","application/pdf")
                self.send_header("Content-Disposition",'inline; filename="Etiketten.pdf"')
                self.send_header("Content-Length",str(len(pdf)))
                self.end_headers(); self.wfile.write(pdf)
                return
            if path=="/api/abfueller_status":
                key=con.execute("SELECT value FROM settings WHERE key='abfuellerKey'").fetchone()
                return self._json({"eingerichtet":bool(key and key["value"]),**_abfueller_zuletzt})
            if path=="/api/backup": return self.api_backup(con,(q.get("format") or [""])[0])
            m=re.match(r"^/api/photos/([^/]+)$",path)
            if m:
                pid=m.group(1)
                if not ID_RE.match(pid): return self._err(400,"Bad id")
                fp=os.path.join(PHOTO_DIR,pid+".jpg")
                # erst nach dem Aufraeumen gespeicherter Eintrag: der naechste Lauf holt das Foto zurueck
                if not os.path.isfile(fp): fp=os.path.join(FOTO_VERWAIST_DIR,pid+".jpg")
                if not os.path.isfile(fp): return self._err(404,"Not found")
                with open(fp,"rb") as f: return self._bytes(f.read(),"image/jpeg",cache=True)
            m=re.match(r"^/api/colonies/([^/]+)$",path)
            if m:
                r=con.execute("SELECT * FROM colonies WHERE id=?",(m.group(1),)).fetchone()
                return self._json(dict(r) if r else None)
            self._err(404,"Not found")
        finally: con.close()

    def api_post(self, path):
        if path=="/api/restore" and re.match(r"application/(x-)?zip",self.headers.get("Content-Type") or "",re.I):
            return self.api_restore_zip()
        if path=="/api/settings":
            body2=self._rjson()
            con2=db()
            try:
                for k,v in body2.items():
                    con2.execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)",(k,str(v)))
                con2.commit()
            finally: con2.close()
            if "waagenIntervall" in body2: _waagen_takt.set()
            return self._json({"ok":True})
        if path=="/api/druckseite":
            if int(self.headers.get("Content-Length",0) or 0)>DRUCK_MAX_BYTES:
                return self._ablehnen(413,"Die Druckseite ist zu groß")
            seite=self._rjson().get("html")
            if not isinstance(seite,str) or not seite: raise ValueError("html fehlt")
            return self._json({"pfad":"/druck/"+druckseite_ablegen(seite)})
        m=re.match(r"^/api/waagen/([^/]+)/abrufen$",path)
        if m:
            neu=waagen_abrufen(m.group(1))
            return self._json({"neu":neu,"fehler":_waagen_status.get(m.group(1),{}).get("fehler","")})
        m=re.match(r"^/api/waagen/([^/]+)/zuordnen$",path)
        if m: return self._waage_zuordnen(m.group(1), self._rjson())
        if path=="/api/waagen_daten_loeschen": return self._messwerte_loeschen(self._rjson())
        m=re.match(r"^/api/waagen_sperre/([^/]+)/aufheben$",path)
        if m: return self._sperre_aufheben(m.group(1))
        m=re.match(r"^/api/waagen_zeitraum/([^/]+)$",path)
        if m: return self._zeitraum_aendern(m.group(1), self._rjson())
        if path=="/api/abfueller_schluessel":
            # Neuer Schluessel, der alte gilt sofort nicht mehr. Im Klartext gibt es ihn nur in dieser Antwort.
            schluessel=secrets.token_hex(16)
            con=db()
            try:
                con.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('abfuellerKey',?)",
                            (hashlib.sha256(schluessel.encode()).hexdigest(),))
                con.commit()
            finally: con.close()
            _abfueller_zuletzt.update(zeit="",version="")
            ip=eigene_adresse() or "IP-DES-SERVERS"
            return self._json({"adresse":f"http://{ip}:{PORT}/api/abfueller#{schluessel}"})
        m=re.match(r"^/api/([a-z_]+)$",path)
        if m and m.group(1) in SCHEMA and m.group(1) not in NUR_SERVER:
            return self._post_zeile(m.group(1), self._rjson())
        if path=="/api/logo":
            if self._upload_zu_gross(UPLOAD_MAX_BYTES): return
            data=self._rraw()
            if not data: return self._err(400,"Leerer Upload")
            if self._abgebrochen(data): return
            # erst daneben schreiben: das alte Logo bleibt, bis das neue vollstaendig da ist
            with open(LOGO_PATH+".tmp","wb") as f: f.write(data)
            os.replace(LOGO_PATH+".tmp",LOGO_PATH)
            return self._json({"ok":True})
        if path=="/api/photos":
            if self._upload_zu_gross(UPLOAD_MAX_BYTES): return
            data=self._rraw()
            if not data: return self._err(400,"Leerer Upload")
            if self._abgebrochen(data): return
            pid=new_id()
            with open(os.path.join(PHOTO_DIR,pid+".jpg"),"wb") as f: f.write(data)
            return self._json({"id":pid})

        con=db()
        try:
            # archive / restore
            m=re.match(r"^/api/colonies/([^/]+)/(archive|restore)$",path)
            if m:
                cid,action=m.group(1),m.group(2)
                if not ID_RE.match(cid): return self._err(400,"Bad id")
                if action=="archive":
                    row=con.execute("SELECT name FROM colonies WHERE id=?",(cid,)).fetchone()
                    name=(row["name"] if row else "") or ""
                    if name and not name.startswith("Archiv-"):
                        name="Archiv-"+name
                    con.execute("UPDATE colonies SET archived=1,archivedAt=?,name=? WHERE id=?",(now_iso(),name,cid))
                    block_erinnerungen_bereinigen(con,cid)
                else:
                    body=self._rjson() or {}
                    target=body.get("apiaryId")
                    row=con.execute("SELECT name FROM colonies WHERE id=?",(cid,)).fetchone()
                    if not row: return self._err(404,NICHT_GEFUNDEN)
                    fehlt=target and self._bezug_fehlt(con,"colonies",{"apiaryId":target})
                    if fehlt: return self._err(404,fehlt)
                    # Name aus dem Fenster (gleicher Name schon vergeben), sonst der alte
                    name=str(body.get("name") or "").strip() or (row["name"] or "").removeprefix("Archiv-") or row["name"]
                    con.execute("UPDATE colonies SET archived=0,archivedAt=NULL,name=? WHERE id=?",(name,cid))
                    if target: con.execute("UPDATE colonies SET apiaryId=? WHERE id=?",(target,cid))
                    volk_einsortieren(con,cid)
                zeitraeume_abgleichen(con)
                con.commit(); return self._json({"ok":True})

            # move colony to different apiary
            m=re.match(r"^/api/colonies/([^/]+)/move$",path)
            if m:
                cid=m.group(1)
                if not ID_RE.match(cid): return self._err(400,"Bad id")
                body=self._rjson()
                target=body.get("apiaryId","")
                if not target: return self._err(400,"apiaryId fehlt")
                fehlt=self._bezug_fehlt(con,"colonies",{"apiaryId":target})
                if fehlt: return self._err(404,fehlt)
                if not self._aendern(con,"colonies",cid,{"apiaryId":target}): return self._err(404,NICHT_GEFUNDEN)
                return self._json({"ok":True})

            body=self._rjson()

            if path=="/api/colonies/bulk-update":
                ids=body.get("ids",[]); fields=body.get("fields",{})
                allowed={"queenYear","queenNr","queenGen","status","source","scaleId","notes","umlarvDate","zielGewicht","setupId"}
                sets={k:v for k,v in fields.items() if k in allowed}
                falsch=beuten_fehler(con,"colonies",sets)
                if falsch: return self._err(400,falsch)
                if sets and ids:
                    if "setupId" in sets:   # anderes Setup: die Abweichungen vom alten gelten nicht mehr
                        con.executemany("UPDATE colonies SET beuteTeile='' WHERE id=? AND COALESCE(setupId,'')<>?",
                                        [(i,sets["setupId"] or "") for i in ids])
                    sql="UPDATE colonies SET "+", ".join(f"{k}=?" for k in sets)+\
                        " WHERE id IN ("+",".join("?"*len(ids))+")"
                    con.execute(sql, list(sets.values())+ids)
                    zeitraeume_abgleichen(con)
                    con.commit()
                return self._json({"ok":True})

            if path in ("/api/entries/clear-fuetterung","/api/colonies/clear-honigraeume",
                        "/api/colonies/clear-demaree","/api/colonies/clear-oxalblock",
                        "/api/colonies/clear-umlarv") and not has_recent_backup(con):
                return self._err(403,f"Diese Aktion benötigt ein Backup, das höchstens {BACKUP_GRACE_DAYS} Tage alt ist. Bitte zuerst ein Backup erstellen.")

            if path=="/api/entries/clear-fuetterung":
                # Eine Fuetterung kann in jedem Eintrag stehen: geloescht wird nur, wo sonst nichts steht
                deleted=geleert=0
                for r in con.execute("SELECT * FROM entries").fetchall():
                    e=parse_entry(r); extra=e["obs_extra"]
                    if not isinstance(extra,dict) or not extra.get("fuetterType"): continue
                    for feld in ("fuetterType","fuetterMenge"): extra.pop(feld,None)
                    if e["type"] in ("","Fütterung") and not eintrag_hat_inhalt(e):
                        con.execute("DELETE FROM entries WHERE id=?",(e["id"],)); deleted+=1
                    else:
                        con.execute("UPDATE entries SET obs_extra=? WHERE id=?",(json.dumps(extra),e["id"])); geleert+=1
                con.execute("DELETE FROM feeding_deleted")
                con.commit()
                return self._json({"ok":True,"deleted":deleted,"geleert":geleert})

            if path=="/api/colonies/clear-honigraeume":
                con.execute("UPDATE colonies SET honigRaeume='[]'")
                con.commit()
                return self._json({"ok":True})

            if path=="/api/colonies/clear-demaree":
                con.execute("UPDATE colonies SET demareeStage='',demareedAt='',demareeEndedAt=''")
                con.commit()
                return self._json({"ok":True})

            if path=="/api/colonies/clear-oxalblock":
                con.execute("UPDATE colonies SET oxalBlockStage='',oxalBlockStartAt='',oxalBlockLastAt=''")
                for c in con.execute("SELECT id FROM colonies").fetchall(): block_erinnerungen_bereinigen(con,c["id"])
                con.commit()
                return self._json({"ok":True})

            if path=="/api/colonies/clear-umlarv":
                con.execute("UPDATE colonies SET umlarvDate=''")
                con.commit()
                return self._json({"ok":True})

            if path=="/api/honey_fillings/umbuchen":
                # Falscher Eimer am Geraet gewaehlt: Glaeser einem anderen Los zuordnen
                ziel=con.execute("SELECT lot,honeyType FROM honey_lots WHERE id=?",(str(body.get("lotId")),)).fetchone()
                if not ziel: return self._err(404,NICHT_GEFUNDEN)
                for gid in body.get("ids",[]):
                    con.execute("UPDATE honey_fillings SET lot=?,honeyType=? WHERE id=?",
                                (ziel["lot"],ziel["honeyType"],str(gid)))
                con.commit(); return self._json({"ok":True})

            if path=="/api/colonies/reorder":
                for i,cid in enumerate(body.get("order",[])):
                    if ID_RE.match(str(cid)):
                        con.execute("UPDATE colonies SET sortOrder=? WHERE id=?",(i,cid))
                con.commit(); return self._json({"ok":True})

            if path=="/api/restore": return self.api_restore(con, body)
            self._err(404,"Not found")
        finally: con.close()

    def _waage_zuordnen(self, sid, body):
        """Volk auf diese Waage stellen (seit v3.0.03). wechselVon: die Waage, auf der es laut App bisher
        steht; stimmt das nicht mehr, wird nichts geaendert. allein: die anderen Voelker kommen herunter."""
        con=db()
        try:
            cid=str(body.get("colonyId") or "")
            if not con.execute("SELECT 1 FROM scales WHERE id=? AND COALESCE(deletedAt,'')=''",(sid,)).fetchone():
                return self._err(404,"Diese Waage gibt es nicht (mehr)")
            c=con.execute("SELECT c.name,s.id AS alt,s.name AS altName FROM colonies c LEFT JOIN scales s ON s.id=c.scaleId "
                          "AND COALESCE(s.deletedAt,'')='' WHERE c.id=? AND COALESCE(c.archived,0)=0",(cid,)).fetchone()
            if not c: return self._err(404,"Dieses Volk gibt es nicht (mehr)")
            if c["alt"] and c["alt"] not in (sid,body.get("wechselVon")):
                return self._err(409,f"{c['name']} steht schon auf der Waage „{c['altName']}“")
            if body.get("allein"):
                con.execute("UPDATE colonies SET scaleId='' WHERE scaleId=? AND id<>? AND COALESCE(archived,0)=0",(sid,cid))
            con.execute("UPDATE colonies SET scaleId=? WHERE id=?",(sid,cid))
            zeitraeume_abgleichen(con); con.commit(); return self._json({"ok":True})
        finally: con.close()

    def _messwerte_loeschen(self, body):
        """Messwerte eines Zeitraums loeschen (seit v3.0.04), mit pruefen=true nur die Vorschau."""
        try: von,bis=int(body.get("von")),int(body.get("bis"))
        except (TypeError,ValueError): von=bis=0
        if body.get("art") not in ("volk","waage") or not 0<=von<bis<=IMMER: return self._err(400,"Ungültiger Zeitraum")
        con=db()
        try:
            erg=messwerte_loeschen(con,body["art"],str(body.get("id") or ""),von,bis,bool(body.get("pruefen")))
            if erg is None: return self._err(404,"Dieses Volk oder diese Waage gibt es nicht (mehr)")
            con.commit(); return self._json(erg)
        finally: con.close()

    def _sperre_aufheben(self, lid):
        """Geloeschten Zeitraum wieder holen. Die Sperre faellt erst, wenn der Abruf gelungen ist."""
        con=db()
        try: s=con.execute("SELECT s.scaleId,w.url FROM scale_locks s JOIN scales w ON w.id=s.scaleId "
                           "AND COALESCE(w.deletedAt,'')='' WHERE s.id=?",(lid,)).fetchone()
        finally: con.close()
        if not s or not (s["url"] or "").strip():
            return self._err(404,"Diese Werte lassen sich nicht mehr holen: Sperre oder Waage gibt es nicht mehr")
        neu=waagen_abrufen(s["scaleId"],lid)
        return self._json({"neu":neu,"fehler":_waagen_status.get(s["scaleId"],{}).get("fehler","")})

    def _zeitraum_aendern(self, pid, body):
        """Beginn/Ende von Hand, z. B. wenn die Waage erst Tage spaeter zugeordnet wurde."""
        von,bis=int(body.get("fromTs") or 0),int(body.get("toTs") or 0)
        con=db()
        try:
            p=con.execute("SELECT * FROM scale_periods WHERE id=?",(pid,)).fetchone()
            if not p: return self._err(404,NICHT_GEFUNDEN)
            if von<=0 or von>jetzt_ts() or (p["toTs"] and (bis<=von or bis>jetzt_ts())):
                return self._err(400,"Der Beginn muss vor dem Ende liegen, beides nicht in der Zukunft")
            # Das Volk davor auf dieser Waage und die Waage davor unter diesem Volk endeten genau hier:
            # ihr Ende wandert mit, sonst ueberlappen sich beide
            con.execute("UPDATE scale_periods SET toTs=? WHERE (scaleId=? OR colonyId=?) AND id<>? AND ABS(toTs-?)<=120 AND fromTs<?",
                        (von,p["scaleId"],p["colonyId"],pid,p["fromTs"],von))
            con.execute("UPDATE scale_periods SET fromTs=?,toTs=? WHERE id=?",(von,bis if p["toTs"] else 0,pid))
            con.commit(); return self._json({"ok":True})
        finally: con.close()

    def _post_zeile(self, tabelle, body):
        """Neuanlage fuer jede Tabelle aus SCHEMA, Sonderfaelle je Tabelle hier.
        Die App schickt in `neueId` eine selbst erzeugte ID mit: Ging nur die
        Antwort verloren (Funkloch) und wird erneut gespeichert, gibt es den
        Datensatz schon - dann wird er geaendert statt ein zweites Mal angelegt."""
        con=db()
        try:
            rid=body.get("neueId")
            if rid is not None and not (isinstance(rid,str) and ID_RE.match(rid)):
                return self._err(400,"Bad id")
            falsch=beuten_fehler(con,tabelle,werte_aus_body(tabelle,body,"post"))
            if falsch: return self._err(400,falsch)
            if rid and con.execute(f"SELECT 1 FROM {tabelle} WHERE id=?",(rid,)).fetchone():
                if tabelle=="honey_lots":
                    falsch=self._los_pruefen(con,werte_aus_body(tabelle,body,"put"),rid)
                    if falsch: return self._err(400,falsch)
                if tabelle not in PUT_GESPERRT: self._aendern(con,tabelle,rid,body)
                return self._json({"id":rid})
            werte=werte_aus_body(tabelle, body, "post")
            fehlt=self._bezug_fehlt(con,tabelle,werte)
            if fehlt: return self._err(404,fehlt)
            if tabelle=="honey_lots":
                falsch=self._los_pruefen(con,werte)
                if falsch: return self._err(400,falsch)
            rid=rid or new_id(); werte["id"]=rid
            jetzt=now_iso()
            if tabelle in POST_CREATED_JETZT: werte["createdAt"]=jetzt
            if tabelle=="colonies":
                werte["archived"]=0; werte["archivedAt"]=None
                # Zielgewicht: falls nicht mitgeschickt, aus allgemeiner Einstellung
                if not body.get("zielGewicht",""):
                    row=con.execute("SELECT value FROM settings WHERE key='zielGewicht'").fetchone()
                    werte["zielGewicht"]=row["value"] if row else "40"
            elif tabelle=="trachten":
                werte["name"]=body.get("name","").strip()
            elif tabelle=="honey_stir_batches":
                werte["status"]="active"; werte["conclusion"]=""
            elif tabelle=="honey_lots":
                werte["fillDay"]=heute()
            elif tabelle in ("honey_products","hive_parts"):
                werte["sortOrder"]=int(con.execute(
                    f"SELECT COALESCE(MAX(sortOrder),-1)+1 FROM {tabelle}").fetchone()[0])
            elif tabelle in ("honey_sales","honey_costs"):
                werte["updatedAt"]=jetzt
            elif tabelle=="sirup_calc":
                werte["createdAt"]=body.get("createdAt","") or jetzt
            if not werte.get("createdAt"): werte["createdAt"]=jetzt
            if tabelle=="entries" and not werte["date"]:
                # ohne Datum rutscht ein Eintrag ans Ende der Stockkarte
                werte["date"]=datetime.now().strftime("%Y-%m-%d")
            zeile_einfuegen(con, tabelle, werte)
            if tabelle=="colonies" and "sortOrder" not in body: volk_einsortieren(con,rid)
            if tabelle in WAAGEN_BEZUG: zeitraeume_abgleichen(con)
            if tabelle=="sirup_calc":
                con.execute("DELETE FROM sirup_calc WHERE id NOT IN (SELECT id FROM sirup_calc ORDER BY createdAt DESC LIMIT 20)")
            con.commit(); return self._json({"id":rid})
        finally: con.close()

    def api_put(self, path):
        con=db()
        try:
            body=self._rjson()
            m=re.match(r"^/api/([a-z_]+)/([^/]+)$",path.split("?",1)[0])  # "?teil=1": siehe putEintrag in app.js
            if not m or m.group(1) not in SCHEMA or m.group(1) in PUT_GESPERRT|NUR_SERVER:
                return self._err(404,"Not found")
            tabelle,rid=m.group(1),m.group(2)
            if not ID_RE.match(rid): return self._err(400,"Bad id")
            if tabelle=="colonies":
                fehlt=self._bezug_fehlt(con,tabelle,{k:v for k,v in body.items() if k=="apiaryId"})
                if fehlt: return self._err(404,fehlt)
            falsch=beuten_fehler(con,tabelle,werte_aus_body(tabelle,body,"put"))
            if falsch: return self._err(400,falsch)
            if tabelle=="honey_lots":
                falsch=self._los_pruefen(con,werte_aus_body(tabelle,body,"put"),rid)
                if falsch: return self._err(400,falsch)
            if not self._aendern(con,tabelle,rid,body): return self._err(404,NICHT_GEFUNDEN)
            self._json({"ok":True})
        finally: con.close()

    def _bezug_fehlt(self, con, tabelle, werte):
        """Meldung, wenn das Volk/der Standort/die Charge zu dieser Zeile fehlt, sonst None."""
        if tabelle not in GEHOERT_ZU: return None
        spalte,ziel,was=GEHOERT_ZU[tabelle]
        if spalte not in werte: return None
        if con.execute(f"SELECT 1 FROM {ziel} WHERE id=?",(werte[spalte],)).fetchone(): return None
        return f"Nicht gespeichert: {was} dazu existiert nicht (mehr) – inzwischen gelöscht?"

    def _aendern(self, con, tabelle, rid, body):
        """Aendert eine Zeile (mit commit). False, wenn es sie nicht (mehr) gibt."""
        if not con.execute(f"SELECT 1 FROM {tabelle} WHERE id=?",(rid,)).fetchone(): return False
        # Voelker und Eintraege: nur mitgeschickte Felder (PUT_TEILWEISE). Die App schickt
        # nur geaenderte Felder (putColony/putEintrag in app.js) - so ueberschreibt ein
        # laenger offener Tab / zweites Geraet keine Felder, die es gar nicht
        # geaendert hat. Dasselbe Feld auf zwei Geraeten: der Letzte gewinnt.
        werte=werte_aus_body(tabelle, body, "put")
        alte_fotos=[]; umzug=False
        if tabelle=="colonies":
            alt=con.execute("SELECT apiaryId,archived,setupId FROM colonies WHERE id=?",(rid,)).fetchone()
            if "setupId" in werte and "beuteTeile" not in werte and (werte["setupId"] or "")!=(alt["setupId"] or ""):
                werte["beuteTeile"]=""   # anderes Setup: die Abweichungen vom alten gelten nicht mehr
            umzug="apiaryId" in werte and werte["apiaryId"]!=alt["apiaryId"] and not alt["archived"]
        elif tabelle=="entries":
            old=con.execute("SELECT photos,photoIds FROM entries WHERE id=?",(rid,)).fetchone()
            alte_fotos=photo_ids(entry_photos(old)) if old else []
            if not werte.get("date"): werte.pop("date",None)  # leeres Datum: das bisherige behalten
        elif tabelle=="honey_stir_entries":
            old=con.execute("SELECT photos FROM honey_stir_entries WHERE id=?",(rid,)).fetchone()
            alte_fotos=photo_ids(json.loads(old["photos"] or "[]")) if old else []
        elif tabelle=="trachten":
            werte["name"]=body.get("name","").strip()
        elif tabelle in ("honey_sales","honey_costs"):
            werte["updatedAt"]=now_iso()
        elif tabelle=="honey_products" and "sortOrder" not in body:
            del werte["sortOrder"]  # zweiter Versuch einer Neuanlage: Platz in der Liste behalten
        elif tabelle=="honey_lots":
            self._los_pruefen(con,werte,rid)      # saeubert die Texte, Fehler sind oben schon abgefangen
            alt=con.execute("SELECT lot,honeyType FROM honey_lots WHERE id=?",(rid,)).fetchone()
            con.execute("UPDATE honey_fillings SET lot=?,honeyType=? WHERE lot=?",
                        (werte.get("lot",alt["lot"]),werte.get("honeyType",alt["honeyType"]),alt["lot"]))
        elif tabelle=="apiaries":
            # Erinnerungen und Ernten speichern den Namen mit und gruppieren danach
            for t in ("reminders","honey_harvests"):
                con.execute(f"UPDATE {t} SET apiaryName=? WHERE apiaryId=?",(werte["name"],rid))
        zeile_aendern(con, tabelle, rid, werte)
        if umzug:
            volk_einsortieren(con,rid)
            block_erinnerungen_umziehen(con,rid,werte["apiaryId"])
        if tabelle=="entries" and "photos" in werte:
            # Altspalte leeren, sonst kaeme das letzte entfernte Foto von dort zurueck
            con.execute("UPDATE entries SET photoIds=NULL WHERE id=?",(rid,))
        if alte_fotos and "photos" in werte:
            neue=photo_ids(body.get("photos",[]))
            delete_photos(con,[p for p in alte_fotos if p not in neue])
        if tabelle in WAAGEN_BEZUG: zeitraeume_abgleichen(con)
        con.commit(); return True

    def api_delete(self, path):
        if path=="/api/logo":
            try: os.remove(LOGO_PATH)
            except FileNotFoundError: pass
            return self._json({"ok":True})
        con=db()
        try:
            m=re.match(r"^/api/(waagen_zeitraum|waagen_komplett)/([^/]+)$",path)
            if m:
                if not (waage_loeschen if m.group(1)=="waagen_komplett" else zeitraum_loeschen)(con,m.group(2)):
                    return self._err(404,NICHT_GEFUNDEN)
                con.commit(); return self._json({"ok":True})
            m=re.match(r"^/api/(apiaries|colonies|entries|scales|trachten|reminders|honey_harvests|sirup_calc|honey_stir_batches|honey_stir_entries|honey_products|honey_sales|honey_costs|honey_lots|honey_fillings|hive_parts|hive_setups)/([^/]+)$",path)
            if not m: return self._err(404,"Not found")
            kind,rid=m.group(1),m.group(2)
            if not ID_RE.match(rid): return self._err(400,"Bad id")
            if kind=="apiaries":
                for c in con.execute("SELECT id FROM colonies WHERE apiaryId=? AND archived=0",(rid,)).fetchall():
                    delete_colony_cascade(con,c["id"])
                con.execute("DELETE FROM apiaries WHERE id=?",(rid,))
            elif kind=="colonies": delete_colony_cascade(con,rid)
            elif kind=="entries":
                e=con.execute("SELECT photos,photoIds FROM entries WHERE id=?",(rid,)).fetchone()
                con.execute("DELETE FROM entries WHERE id=?",(rid,))
                if e: delete_photos(con,photo_ids(entry_photos(e)))
            elif kind=="reminders":
                con.execute("DELETE FROM reminders WHERE id=?",(rid,))
            elif kind=="honey_harvests":
                con.execute("DELETE FROM honey_harvests WHERE id=?",(rid,))
            elif kind=="sirup_calc":
                con.execute("DELETE FROM sirup_calc WHERE id=?",(rid,))
            elif kind=="scales":
                con.execute("UPDATE colonies SET scaleId='' WHERE scaleId=?",(rid,))
                if con.execute("SELECT 1 FROM scale_readings WHERE scaleId=? LIMIT 1",(rid,)).fetchone():
                    # Die Messwerte bleiben im Archiv, deshalb auch Name und Zeitraeume der Waage
                    con.execute("UPDATE scales SET deletedAt=? WHERE id=?",(now_iso(),rid))
                else:
                    for t in ("scale_periods","scale_locks"): con.execute(f"DELETE FROM {t} WHERE scaleId=?",(rid,))
                    con.execute("DELETE FROM scales WHERE id=?",(rid,))
            elif kind=="trachten":
                con.execute("DELETE FROM trachten WHERE id=?",(rid,))
            elif kind=="hive_parts": beutenteil_loeschen(con,rid)
            elif kind=="hive_setups":
                con.execute("UPDATE colonies SET setupId='',beuteTeile='' WHERE setupId=?",(rid,))
                con.execute("DELETE FROM hive_setups WHERE id=?",(rid,))
                con.execute("DELETE FROM settings WHERE key='setupStandard' AND value=?",(rid,))
            elif kind=="honey_stir_batches":
                ids=[]
                for e in con.execute("SELECT photos FROM honey_stir_entries WHERE batchId=?",(rid,)).fetchall():
                    ids+=photo_ids(json.loads(e["photos"] or "[]"))
                con.execute("DELETE FROM honey_stir_entries WHERE batchId=?",(rid,))
                con.execute("DELETE FROM honey_stir_batches WHERE id=?",(rid,))
                delete_photos(con,ids)
            elif kind=="honey_stir_entries":
                e=con.execute("SELECT photos FROM honey_stir_entries WHERE id=?",(rid,)).fetchone()
                con.execute("DELETE FROM honey_stir_entries WHERE id=?",(rid,))
                if e: delete_photos(con,photo_ids(json.loads(e["photos"] or "[]")))
            elif kind=="honey_products":
                self._produkt_in_verkaeufen_merken(con,rid)
                con.execute("DELETE FROM honey_products WHERE id=?",(rid,))
            elif kind=="honey_sales":
                con.execute("DELETE FROM honey_sales WHERE id=?",(rid,))
            elif kind=="honey_costs":
                con.execute("DELETE FROM honey_costs WHERE id=?",(rid,))
            elif kind=="honey_lots":
                con.execute("DELETE FROM honey_fillings WHERE lot IN (SELECT lot FROM honey_lots WHERE id=?)",(rid,))
                con.execute("DELETE FROM honey_lots WHERE id=?",(rid,))
            elif kind=="honey_fillings":
                con.execute("DELETE FROM honey_fillings WHERE id=?",(rid,))
            if kind in WAAGEN_BEZUG: zeitraeume_abgleichen(con)
            con.commit(); self._json({"ok":True})
        finally: con.close()

    def _produkt_in_verkaeufen_merken(self, con, pid):
        """Vor dem Loeschen Glasgroesse und Art in die Verkaufszeilen schreiben, sonst
        zaehlen alte Verkaeufe in der Auswertung als "Sonstiges" mit 0 kg Honig."""
        p=con.execute("SELECT sizeGrams,kind FROM honey_products WHERE id=?",(pid,)).fetchone()
        if not p: return
        for v in con.execute("SELECT id,items FROM honey_sales WHERE items LIKE ?",(f"%{pid}%",)).fetchall():
            try: items=json.loads(v["items"] or "[]")
            except ValueError: continue
            for it in items:
                if isinstance(it,dict) and it.get("productId")==pid:
                    it["sizeGrams"]=p["sizeGrams"]; it["kind"]=p["kind"]
            con.execute("UPDATE honey_sales SET items=? WHERE id=?",(json.dumps(items),v["id"]))

    def api_backup(self, con, fmt=""):
        """Export als JSON (nur Daten) oder mit format=zip als ZIP: backup.json +
        photos/<id>.jpg. Das ZIP wird in eine Temp-Datei unter DATA_DIR gebaut
        (nicht /tmp - das ist oft eine RAM-Disk) und in Bloecken ausgeliefert."""
        def vermerken():
            # erst wenn die Datei fertig ist - scheitert der Bau (Platte voll),
            # gilt sonst ein nie entstandenes Backup als "aktuell"
            con.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('_lastBackupAt',?)",(now_iso(),))
            con.commit()
        out=self._backup_daten(con)
        if fmt=="zip":
            datum=datetime.now().strftime("%Y-%m-%d")
            with tempfile.TemporaryFile(dir=DATA_DIR) as tmp:
                with zipfile.ZipFile(tmp,"w") as zf:
                    zf.writestr("backup.json", json.dumps(out), compress_type=zipfile.ZIP_DEFLATED)
                    if os.path.isdir(PHOTO_DIR):
                        for name in sorted(os.listdir(PHOTO_DIR)):
                            if BACKUP_FOTO_RE.match("photos/"+name):
                                # JPEGs sind schon komprimiert - nur ablegen spart CPU auf dem Pi
                                zf.write(os.path.join(PHOTO_DIR,name),"photos/"+name,compress_type=zipfile.ZIP_STORED)
                    with zf.open(zipfile.ZipInfo(BACKUP_MESSWERTE),"w",force_zip64=True) as roh, \
                         gzip.open(roh,"wt",encoding="utf-8") as f:
                        for z in con.execute(f"SELECT scaleId,{','.join(MESSWERT_SPALTEN)} FROM scale_readings"):
                            f.write(json.dumps(list(z))+"\n")
                tmp.seek(0,2); groesse=tmp.tell(); tmp.seek(0)
                vermerken()
                self.send_response(200)
                self.send_header("Content-Type","application/zip")
                self.send_header("Content-Disposition",f'attachment; filename="beetown-backup-{datum}.zip"')
                self.send_header("Content-Length",str(groesse))
                self.end_headers()
                shutil.copyfileobj(tmp,self.wfile,1<<20)
            return
        body=json.dumps(out).encode()
        vermerken()
        self.send_response(200)
        self.send_header("Content-Type","application/json; charset=utf-8")
        self.send_header("Content-Disposition",'attachment; filename="beetown-backup.json"')
        self.send_header("Content-Length",str(len(body)))
        self.end_headers(); self.wfile.write(body)

    def api_restore_zip(self):
        """Import eines ZIP-Backups (backup.json + photos/). Upload wird in
        Bloecken in eine Temp-Datei geschrieben statt komplett in den RAM."""
        n=int(self.headers.get("Content-Length",0))
        if n<=0: return self._err(400,"Leerer Upload")
        if n>RESTORE_MAX_BYTES: return self._err(413,"Backup-Datei zu groß")
        with tempfile.TemporaryFile(dir=DATA_DIR) as tmp:
            rest=n
            while rest>0:
                chunk=self.rfile.read(min(rest,1<<20))
                if not chunk: return self._err(400,"Upload abgebrochen")
                tmp.write(chunk); rest-=len(chunk)
            tmp.seek(0)
            try: zf=zipfile.ZipFile(tmp)
            except zipfile.BadZipFile: return self._err(400,"Keine gültige Backup-Datei (ZIP defekt)")
            with zf:
                try: data=json.loads(zf.read("backup.json").decode())
                except KeyError: return self._err(400,"Keine gültige Backup-Datei (backup.json fehlt)")
                if not isinstance(data,dict) or data.get("app")!="imkerei":
                    return self._err(400,"Keine gültige Backup-Datei")
                # Fotos zuerst: zusaetzliche Dateien schaden nicht, falls danach
                # der Datenbank-Teil scheitert (der wird dann komplett zurueckgerollt).
                os.makedirs(PHOTO_DIR,exist_ok=True)
                defekt=0
                for info in zf.infolist():
                    if info.is_dir() or not BACKUP_FOTO_RE.match(info.filename): continue
                    ziel=os.path.join(PHOTO_DIR,info.filename.split("/",1)[1])
                    try:
                        with zf.open(info) as src, open(ziel+".restore-tmp","wb") as dst:
                            shutil.copyfileobj(src,dst,1<<20)
                    except (zipfile.BadZipFile, zlib.error, EOFError):
                        # ein kaputtes Foto darf die Stockkarten nicht mit aufhalten
                        if os.path.exists(ziel+".restore-tmp"): os.remove(ziel+".restore-tmp")
                        defekt+=1; continue
                    os.replace(ziel+".restore-tmp",ziel)
                con=db()
                try:
                    if BACKUP_MESSWERTE in zf.namelist():
                        # erst in api_restore bestaetigt: scheitert dort etwas, bleibt alles beim Alten
                        con.execute("DELETE FROM scale_readings")
                        with zf.open(BACKUP_MESSWERTE) as roh, gzip.open(roh,"rt",encoding="utf-8") as f:
                            con.executemany(f"INSERT OR REPLACE INTO scale_readings(scaleId,{','.join(MESSWERT_SPALTEN)}) "
                                            f"VALUES(?{',?'*len(MESSWERT_SPALTEN)})",(json.loads(zeile) for zeile in f))
                    return self.api_restore(con,data,defekt)
                finally: con.close()

    def _backup_daten(self, con):
        return {"app":"imkerei","version":9,
             "apiaries":rows(con,"SELECT * FROM apiaries"),
             "colonies":rows(con,"SELECT * FROM colonies"),
             "entries":[parse_entry(r) for r in con.execute("SELECT * FROM entries").fetchall()],
             "scales":rows(con,"SELECT * FROM scales"),
             "trachten":rows(con,"SELECT * FROM trachten"),
             "hive_parts":rows(con,"SELECT * FROM hive_parts"),
             "hive_setups":rows(con,"SELECT * FROM hive_setups"),
             "honey_harvests":rows(con,"SELECT * FROM honey_harvests"),
             "reminders":[parse_reminder(r) for r in con.execute("SELECT * FROM reminders").fetchall()],
             "sirup_calc":rows(con,"SELECT * FROM sirup_calc"),
             "honey_stir_batches":rows(con,"SELECT * FROM honey_stir_batches"),
             "honey_stir_entries":[parse_stir_entry(r) for r in con.execute("SELECT * FROM honey_stir_entries").fetchall()],
             "honey_products":[parse_product(r) for r in con.execute("SELECT * FROM honey_products").fetchall()],
             "honey_sales":[parse_sale(r) for r in con.execute("SELECT * FROM honey_sales").fetchall()],
             "honey_costs":rows(con,"SELECT * FROM honey_costs"),
             "honey_lots":rows(con,"SELECT * FROM honey_lots"),
             "honey_fillings":rows(con,"SELECT * FROM honey_fillings"),
             "feeding_deleted":rows(con,"SELECT * FROM feeding_deleted"),
             "scale_periods":rows(con,"SELECT * FROM scale_periods"),
             "scale_events":rows(con,"SELECT * FROM scale_events"),
             "scale_locks":rows(con,"SELECT * FROM scale_locks"),
             "settings":rows(con,"SELECT * FROM settings")}

    def api_restore(self, con, body, fotos_defekt=0):
        if not isinstance(body,dict) or body.get("app")!="imkerei": return self._err(400,"Keine gültige Backup-Datei")
        # Der Schalter fuer den Passwortschutz gehoert zu DIESER Installation,
        # nicht zu den Daten: ein Backup, in dem er aus war, darf den Schutz
        # beim Einspielen nicht still abschalten (seit v2.9.61).
        zugang_aus=con.execute("SELECT value FROM settings WHERE key='zugangDeaktiviert'").fetchone()
        # Ein verbundener Honigabfueller bleibt verbunden, sonst nimmt BeeTown seine Glaeser nicht mehr an
        abfueller=con.execute("SELECT value FROM settings WHERE key='abfuellerKey'").fetchone()
        for t in list(SCHEMA)+["settings"]: con.execute(f"DELETE FROM {t}")
        if zugang_aus:
            con.execute("INSERT INTO settings(key,value) VALUES('zugangDeaktiviert',?)",(zugang_aus["value"],))
        for tabelle in SCHEMA:
            for zeile in body.get(tabelle,[]):
                werte=werte_aus_body(tabelle, zeile, "restore")
                werte["id"]=zeile["id"]
                if tabelle=="entries" and not zeile.get("photos"):
                    # sehr alte Backups: nur photoIds statt photos
                    werte["photos"]=json.dumps([{"id":p,"caption":""} for p in zeile.get("photoIds",[])])
                elif tabelle in ("honey_sales","honey_costs"):
                    werte["updatedAt"]=zeile.get("updatedAt") or zeile.get("createdAt","")
                elif tabelle=="honey_products":
                    # sehr alte Backups: Spalten gab es noch nicht
                    werte.update(produkt_standards(zeile.get("name"),
                                                   {"color","sortOrder","kind"}-set(zeile)))
                zeile_einfuegen(con, tabelle, werte)
        for s in body.get("settings",[]):
            if s.get("key")=="zugangDeaktiviert": continue
            con.execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)",
                (s.get("key",""),s.get("value","")))
        if abfueller:
            con.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('abfuellerKey',?)",(abfueller["value"],))
        if "hive_parts" not in body: beuten_anlegen(con)   # Backups vor v3.0.01 kennen noch keine Beuten
        zeitraeume_abgleichen(con)   # Backups vor v2.9.88 kennen noch keine Zeitraeume
        con.commit()
        _waagen_takt.set()
        verwaiste_fotos_zurueckholen(referenced_photo_ids(con))
        self._json({"ok":True,"fotosDefekt":fotos_defekt})

    def log_message(self, fmt, *args): pass


def main():
    init_db()
    threading.Thread(target=_fotos_aufraeumen_schleife, daemon=True, name="fotos-aufraeumen").start()
    threading.Thread(target=_waagen_schleife, daemon=True, name="waagen-abruf").start()
    httpd = ThreadingHTTPServer((HOST,PORT),Handler)
    print(f"BeeTown-Server läuft auf http://{HOST}:{PORT}  (Daten: {DATA_DIR})")
    try: httpd.serve_forever()
    except KeyboardInterrupt: httpd.shutdown()

if __name__=="__main__": main()
