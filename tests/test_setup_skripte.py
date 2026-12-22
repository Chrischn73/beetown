"""setup/imkerei-backup.sh: Ein abgebrochenes Archiv darf nie als neuestes
Backup dastehen, und ein USB-Problem darf das lokale Backup nicht beruehren."""
import os
import re
import subprocess
import tarfile

import pytest

SETUP = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "setup")


@pytest.fixture
def backup(tmp_path):
    """Kopie des Skripts mit Pfaden in tmp_path; `lauf(tar_rc=, usb=, cp_rc=)` startet es."""
    quelle, ziel, usb, attrappen = (tmp_path / n for n in ("imkerei", "backup", "usb", "bin"))
    for ordner in (quelle / "data", ziel, usb, attrappen):
        ordner.mkdir(parents=True)
    (quelle / "server.py").write_text("x")
    text = open(os.path.join(SETUP, "imkerei-backup.sh"), encoding="utf-8").read()
    for name, wert in (("SRC_DIR", quelle), ("DEST_DIR", ziel), ("USB_MOUNT", usb),
                       ("CONFIG_FILE", tmp_path / "backup.conf"), ("SCRIPT_DIR", SETUP)):
        text, n = re.subn(rf"(?m)^{name}=.*$", f'{name}="{wert}"', text)
        assert n == 1, name
    skript = tmp_path / "backup.sh"
    skript.write_text(text)

    def attrappe(name, inhalt):
        pfad = attrappen / name
        pfad.write_text("#!/bin/bash\n" + inhalt)
        pfad.chmod(0o755)

    def lauf(tar_rc=0, usb_da=False, cp_rc=0):
        attrappe("tar", f'/usr/bin/env -i PATH=/usr/bin:/bin tar "$@"; exit {tar_rc}\n')
        attrappe("cp", f'/usr/bin/env -i PATH=/usr/bin:/bin cp "$@"; exit {cp_rc}\n')
        attrappe("mountpoint", f"exit {0 if usb_da else 1}\n")
        attrappe("mount", "exit 1\n")
        return subprocess.run(["bash", str(skript)], capture_output=True, text=True, timeout=60,
                              env={**os.environ, "PATH": f"{attrappen}:{os.environ['PATH']}"})

    lauf.ziel, lauf.usb = ziel, usb
    return lauf


def _archive(ordner):
    return sorted(n for n in os.listdir(ordner) if not n.startswith(".imkerei-fingerprint"))


def _alte_archive(ordner, anzahl):
    for i in range(anzahl):
        (ordner / f"imkerei-backup-2026-{i // 28 + 1:02d}-{i % 28 + 1:02d}-030000.tar.gz").write_bytes(b"alt")


def test_backup_normal(backup):
    erg = backup(usb_da=True)
    assert erg.returncode == 0, erg.stderr
    lokal = _archive(backup.ziel)
    assert len(lokal) == 1 and _archive(backup.usb) == lokal
    with tarfile.open(backup.ziel / lokal[0]) as tar:
        assert "imkerei/server.py" in tar.getnames()


def test_backup_datei_waehrend_des_lesens_geaendert(backup):
    assert backup(tar_rc=1).returncode == 0
    assert len(_archive(backup.ziel)) == 1


def test_backup_abbruch_hinterlaesst_kein_archiv_und_raeumt_auf(backup):
    _alte_archive(backup.ziel, 33)
    erg = backup(tar_rc=2)
    assert erg.returncode == 1 and "Backup fehlgeschlagen" in erg.stderr
    rest = _archive(backup.ziel)
    assert rest and len(rest) <= 30 and all(n.startswith("imkerei-backup-2026-0") for n in rest)


def test_backup_usb_fehler_laesst_lokales_backup_stehen(backup):
    erg = backup(usb_da=True, cp_rc=1)
    assert erg.returncode == 1 and "USB-Stick fehlgeschlagen" in erg.stderr
    assert len(_archive(backup.ziel)) == 1 and _archive(backup.usb) == []
