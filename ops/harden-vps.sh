#!/usr/bin/env bash
# Durcissement d'un serveur Ubuntu 22.04/24.04 ou Debian 12 (appelé par install.sh --harden, ou seul).
# À exécuter en root, APRÈS avoir copié votre clé SSH publique dans ~/.ssh/authorized_keys d'un utilisateur sudo.
set -euo pipefail
ADMIN_USER="${1:?Usage : harden-vps.sh <utilisateur_admin> [port_ssh]}"
SSH_PORT="${2:-22}"
id "$ADMIN_USER" >/dev/null
[[ -s "/home/$ADMIN_USER/.ssh/authorized_keys" ]] || { echo "Aucune clé SSH pour $ADMIN_USER : abandon (risque de blocage)."; exit 1; }

apt-get update && apt-get -y upgrade
apt-get -y install ufw fail2ban unattended-upgrades apt-listchanges ca-certificates curl gnupg auditd

# Mises à jour de sécurité automatiques
dpkg-reconfigure -f noninteractive unattended-upgrades

# SSH : clés uniquement, pas de root, pas de mot de passe
cat > /etc/ssh/sshd_config.d/99-kalanje.conf <<CONF
Port $SSH_PORT
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
MaxAuthTries 3
LoginGraceTime 30
X11Forwarding no
AllowUsers $ADMIN_USER
CONF
systemctl restart ssh || systemctl restart sshd

# Pare-feu : SSH, HTTP, HTTPS uniquement
ufw default deny incoming
ufw default allow outgoing
ufw allow "$SSH_PORT"/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
# Ports supplémentaires (instance locale : console sur 8443)
for p in ${EXTRA_PORTS:-}; do ufw allow "$p"/tcp; done
ufw --force enable

# Anti-force brute SSH
cat > /etc/fail2ban/jail.d/kalanje.conf <<CONF
[sshd]
enabled = true
port = $SSH_PORT
maxretry = 4
bantime = 1h
findtime = 10m
CONF
systemctl enable --now fail2ban

# Noyau : protections réseau
cat > /etc/sysctl.d/99-kalanje.conf <<CONF
net.ipv4.conf.all.rp_filter=1
net.ipv4.conf.all.accept_redirects=0
net.ipv4.conf.all.send_redirects=0
net.ipv4.icmp_echo_ignore_broadcasts=1
net.ipv4.tcp_syncookies=1
kernel.kptr_restrict=2
kernel.dmesg_restrict=1
CONF
sysctl --system

# Docker (dépôt officiel)
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$(. /etc/os-release && echo "$ID")/gpg" | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/$(. /etc/os-release && echo "$ID") $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
  apt-get update && apt-get -y install docker-ce docker-ce-cli containerd.io docker-compose-plugin
fi
cat > /etc/docker/daemon.json <<CONF
{ "live-restore": true, "no-new-privileges": true, "log-driver": "json-file", "log-opts": { "max-size": "20m", "max-file": "5" } }
CONF
systemctl restart docker
usermod -aG docker "$ADMIN_USER"
echo "✔ VPS durci. Reconnectez-vous en SSH sur le port $SSH_PORT avec $ADMIN_USER avant de fermer cette session."
