#!/usr/bin/env python3
"""Modem GSM simulé (commandes AT) sur un pseudo-terminal, pour tester l'envoi de SMS hors connexion.
Affiche le chemin du port, puis journalise chaque SMS reçu (JSON par ligne) dans le fichier passé en argument."""
import json, os, select, sys, tty

log_path = sys.argv[1]
master, slave = os.openpty()
tty.setraw(slave)
print(os.ttyname(slave), flush=True)
buf, ucs2, number, composing = b"", False, None, False

def reply(s):
    os.write(master, s.encode("latin1"))

def decode(s):
    if ucs2:
        try:
            return bytes.fromhex(s).decode("utf-16-be")
        except ValueError:
            return s
    return s

while True:
    r, _, _ = select.select([master], [], [], 0.5)
    if not r:
        if os.getppid() == 1:
            break
        continue
    try:
        data = os.read(master, 4096)
    except OSError:
        break
    buf += data
    while True:
        if composing:
            if b"\x1a" not in buf:
                break
            text, buf = buf.split(b"\x1a", 1)
            composing = False
            with open(log_path, "a") as f:
                f.write(json.dumps({"to": decode(number), "text": decode(text.decode("latin1")), "ucs2": ucs2}) + "\n")
            reply("\r\n+CMGS: 42\r\n\r\nOK\r\n")
            continue
        if b"\r" not in buf:
            break
        line, buf = buf.split(b"\r", 1)
        cmd = line.decode("latin1").strip()
        if not cmd.upper().startswith("AT"):
            continue
        u = cmd.upper()
        if u.startswith("AT+CMGS="):
            number = cmd.split("=", 1)[1].strip('"')
            composing = True
            reply("\r\n> ")
        elif u == "AT+CPIN?":
            reply("\r\n+CPIN: READY\r\n\r\nOK\r\n")
        elif u == "AT+CGMM":
            reply("\r\nSIM800 R14\r\n\r\nOK\r\n")
        elif u == "AT+CSQ":
            reply("\r\n+CSQ: 22,0\r\n\r\nOK\r\n")
        elif u == "AT+COPS?":
            reply('\r\n+COPS: 0,0,"Orange ML"\r\n\r\nOK\r\n')
        elif u == "AT+CREG?":
            reply("\r\n+CREG: 0,1\r\n\r\nOK\r\n")
        else:
            if u.startswith("AT+CSCS="):
                ucs2 = "UCS2" in u
            reply("\r\nOK\r\n")
