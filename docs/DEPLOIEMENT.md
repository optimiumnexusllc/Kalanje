# Déploiement, mise en service et mises à jour de Kalanjɛ

Tout est automatisé par deux outils :

- **`install.sh`** installe, met à jour et répare. Il clone lui-même le dépôt, ou utilise le clone depuis lequel on le lance.
  Il est **idempotent** : le relancer ne touche ni aux secrets ni aux données.
- **`kalanjectl`** sert à l’exploitation courante : état, mises à jour vérifiées, retour arrière, sauvegardes, diagnostic, historique.

Ce document donne **toutes les commandes**, dans l’ordre, de la machine vierge à la plateforme en production.

## Aide-mémoire

```bash
# Installer le serveur central : une commande
curl -fsSL https://raw.githubusercontent.com/optimiumnexusllc/Kalanje/main/install.sh | sudo bash -s -- \
  central --domain kalanje.com --email ops@kalanje.com --admin admin@kalanje.com

# … ou depuis un clone git
sudo git clone https://github.com/optimiumnexusllc/Kalanje.git /opt/kalanje
cd /opt/kalanje && sudo ./install.sh central --domain kalanje.com --email ops@kalanje.com --admin admin@kalanje.com

# … ou avec l'assistant interactif
cd /opt/kalanje && sudo ./install.sh

# Instance locale d'un établissement (commande copiée depuis la console › Synchronisation)
curl -fsSL https://raw.githubusercontent.com/optimiumnexusllc/Kalanje/main/install.sh | sudo bash -s -- \
  edge --central https://api.kalanje.com --code KJ-XXXX-XXXX-XXXX-XXXX

# Exploiter
sudo kalanjectl status                 # état
sudo kalanjectl update --check         # nouvelle version disponible ?
sudo kalanjectl update                 # sauvegarde → mise à jour → tests (retour arrière automatique si échec)
sudo kalanjectl rollback               # revenir à la version précédente
sudo kalanjectl doctor                 # diagnostic avec conseils
sudo kalanjectl history                # historique des opérations
```

| Parcours | Durée | Section |
|---|---|---|
| Préparer le serveur et le DNS | 15 min | [1](#1-préparer-le-serveur) · [2](#2-dns) |
| Installer le serveur central | 5 à 15 min | [3](#3-installer-le-serveur-central) |
| Mettre en service | 15 min | [5](#5-mise-en-service) |
| Installer une instance locale (établissement) | 5 à 15 min | [6](#6-instance-locale-dun-établissement) |
| Mettre à jour, revenir en arrière | 2 à 10 min | [7](#7-mises-à-jour) |

---

## 1. Préparer le serveur

**Serveur central** : VPS sous Ubuntu 22.04 ou 24.04, ou Debian 12. Prévoir 4 Go de mémoire, 40 Go de disque, les ports 80 et 443, et une IP publique fixe.
Hébergement conseillé : en Afrique de l’Ouest ou en Europe proche, pour une latence faible depuis Bamako.

```bash
# Depuis votre ordinateur : première connexion
ssh root@<IP_DU_VPS>

# Sur le VPS : utilisateur d'administration (le durcissement interdira ensuite la connexion root)
adduser deploy
usermod -aG sudo deploy
exit

# Depuis votre ordinateur : déposer votre clé SSH, puis vérifier la connexion par clé
ssh-copy-id deploy@<IP_DU_VPS>
ssh deploy@<IP_DU_VPS>
```

Si vous n’avez pas encore de clé SSH : `ssh-keygen -t ed25519` sur votre ordinateur.

## 2. DNS

Chez votre fournisseur de domaine, créez ces enregistrements de type A (TTL 300) vers l’IP du VPS :

| Nom | Rôle |
|---|---|
| `kalanje.com` | portail des parents |
| `admin.kalanje.com` | console d’administration |
| `api.kalanje.com` | API (application mobile, instances locales) |
| `parents.kalanje.com` | portail des parents |
| `*.kalanje.com` | un environnement par établissement (`lycee-excellence.kalanje.com`…) |

```bash
# Vérification (doit afficher l'IP du VPS pour chaque ligne)
for h in kalanje.com admin.kalanje.com api.kalanje.com parents.kalanje.com test.kalanje.com; do
  printf '%-24s %s\n' "$h" "$(getent ahostsv4 "$h" | awk 'NR==1{print $1}')"
done
```

L’installateur refait ce contrôle et s’arrête en affichant les enregistrements manquants.

## 3. Installer le serveur central

### Option A : une seule commande (le script clone le dépôt dans `/opt/kalanje`)

```bash
curl -fsSL https://raw.githubusercontent.com/optimiumnexusllc/Kalanje/main/install.sh | sudo bash -s -- central \
  --domain kalanje.com \
  --email ops@kalanje.com \
  --admin admin@kalanje.com \
  --sms-url https://passerelle-sms.example/api/send --sms-token 'JETON' --sms-sender Kalanje \
  --smtp-host smtp.example.com --smtp-user no-reply@kalanje.com --smtp-pass 'MOT_DE_PASSE' \
  --harden --ssh-user deploy \
  --auto-update
```

### Option B : depuis un clone git (le clone devient l’installation)

```bash
sudo apt-get update && sudo apt-get install -y git
sudo git clone https://github.com/optimiumnexusllc/Kalanje.git /opt/kalanje
cd /opt/kalanje
sudo ./install.sh central --domain kalanje.com --email ops@kalanje.com --admin admin@kalanje.com --harden --ssh-user deploy
```

Pour installer une version précise, ajoutez `--ref v1.2.0`.

### Option C : assistant interactif

```bash
sudo git clone https://github.com/optimiumnexusllc/Kalanje.git /opt/kalanje && cd /opt/kalanje && sudo ./install.sh
```

L’assistant pose les questions : type d’installation, domaine, e-mails, certificats, SMS, durcissement, mises à jour automatiques.

### Toutes les options

| Option | Effet |
|---|---|
| `central` / `edge` | Serveur central ou instance locale |
| `--domain`, `--email`, `--admin` | Domaine, e-mail Let’s Encrypt, e-mail du premier super-administrateur |
| `--tls acme\|internal` | Let’s Encrypt (défaut) ou autorité interne (préproduction sans domaine public) |
| `--http-port N` / `--https-port N` | Ports publics du serveur central (défaut 80 et 443). Autres ports : derrière un autre proxy ou avec `--tls internal`, Let’s Encrypt exigeant 80 et 443 |
| `--channel stable\|main` | **stable** (défaut) : dernière version publiée `vX.Y.Z` ; **main** : développement |
| `--ref R` | Version précise : étiquette, branche ou commit (prioritaire sur le canal) |
| `--auto-update` / `--no-auto-update` | Mises à jour automatiques hebdomadaires. Défaut : activées sur une instance locale, désactivées sur le central |
| `--images auto\|pull\|build` | Images publiées sur GHCR, compilation locale, ou automatique (défaut) |
| `--harden --ssh-user U [--ssh-port P]` | Pare-feu, SSH par clé uniquement, fail2ban, mises à jour de sécurité, noyau |
| `--sms-url`, `--sms-token`, `--sms-sender`, `--sms-sender-api` | Passerelle SMS et API d’enregistrement des noms d’expéditeur |
| `--smtp-host`, `--smtp-port`, `--smtp-user`, `--smtp-pass` | Envoi d’e-mails |
| `--dir D` | Répertoire. Défaut : installation existante, sinon clone courant, sinon `/opt/kalanje` |
| `--source CHEMIN` | Copie locale du code sans git (réseau coupé) |
| `--skip-dns-check`, `--no-systemd`, `--yes`, `--dry-run`, `--version`, `--help` | Divers ; `--dry-run` simule sans rien modifier |

### Ce que fait l’installateur, étape par étape

1. **Contrôles** : système, architecture x86 ou ARM, mémoire, disque, ports, DNS.
2. **Paquets** : Docker et Compose depuis le dépôt officiel, git, synchronisation de l’heure (NTP, indispensable à la double authentification).
3. **Code** : clonage, ou mise à jour du dépôt git, sur le canal ou la version demandés.
   Si le dépôt a été modifié localement, il est conservé tel quel et un avertissement s’affiche.
   Une ancienne installation sans git est convertie en dépôt git, sans toucher à `.env`.
4. **Durcissement** (option `--harden`).
5. **Secrets** : générés aléatoirement dans `/opt/kalanje/.env` (droits 600). Ils ne sont **jamais affichés et jamais régénérés**.
6. **Images** : téléchargées depuis `ghcr.io/optimiumnexusllc` si elles sont publiées, sinon compilées sur place.
7. **Démarrage** : base de données avec un rôle applicatif restreint, API (migrations automatiques), console, portail, Caddy (HTTPS).
8. **Super-administrateur** : mot de passe provisoire enregistré dans `/root/kalanje-identifiants.txt`.
9. **Exploitation** :
   - commande `kalanjectl` ;
   - démarrage au boot ;
   - sauvegarde chiffrée quotidienne ;
   - surveillance toutes les 5 minutes, avec redémarrage automatique ;
   - mises à jour automatiques en option ;
   - rotation des journaux ;
   - configuration enregistrée dans `/etc/kalanje.conf`.
10. **Tests de fumée** : API, console, portail, thème, HSTS, CSP, API protégée, certificat. L’opération est inscrite dans l’historique.

## 4. Vérifier

```bash
sudo kalanjectl status       # services, version, sauvegarde, certificat
sudo kalanjectl doctor       # diagnostic complet (DNS, certificat, heure, disque, mémoire, sauvegardes, SMS, git)
sudo kalanjectl smoke        # tests de fumée
sudo cat /root/kalanje-identifiants.txt
```

## 5. Mise en service

1. Ouvrez `https://admin.<domaine>` et connectez-vous avec les identifiants initiaux. Changez le mot de passe, puis activez la double authentification.
2. Supprimez le fichier des identifiants : `sudo shred -u /root/kalanje-identifiants.txt`
3. Dans *Établissements*, créez chaque établissement. Son environnement `https://<slug>.<domaine>` est immédiatement disponible.
4. Dans *Personnalisation*, réglez la marque de la plateforme, puis celle de chaque établissement.
5. Dans *Personnalisation › SMS et e-mails*, renseignez le nom d’expéditeur de chaque école. La demande d’enregistrement est créée automatiquement
   (voir [section 10](#10-sms--passerelle-et-noms-dexpéditeur)).
6. Dans *Synchronisation › Enrôler*, ajoutez les instances locales des établissements (voir [section 6](#6-instance-locale-dun-établissement)).
7. Rendez les images publiques, une seule fois après la première publication : sur GitHub, *Packages › kalanje-api, kalanje-web, kalanje-admin ›
   Package settings › Change visibility › Public*. Sinon, l’installateur compile les images sur place, ce qui est plus long mais sans conséquence.

## 6. Instance locale d’un établissement

Un mini-PC fait tourner toute la plateforme sur le réseau de l’école, **même sans Internet**. Il se synchronise dès que la connexion revient.

**Matériel** : mini-PC x86 ou ARM 64 bits, 8 Go de mémoire, SSD de 256 Go, câble Ethernet, **onduleur**.
**Système** : Ubuntu Server 24.04 ou Debian 12, installé avec un utilisateur sudo.

```bash
# 1. Console du serveur central › Synchronisation › Enrôler une instance locale → copier la commande affichée :
curl -fsSL https://raw.githubusercontent.com/optimiumnexusllc/Kalanje/main/install.sh | sudo bash -s -- \
  edge --central https://api.kalanje.com --code KJ-XXXX-XXXX-XXXX-XXXX

# Variante depuis un clone git
sudo apt-get update && sudo apt-get install -y git
sudo git clone https://github.com/optimiumnexusllc/Kalanje.git /opt/kalanje
cd /opt/kalanje && sudo ./install.sh edge --central https://api.kalanje.com --code KJ-XXXX-XXXX-XXXX-XXXX

# 2. Vérifier
sudo kalanjectl status && sudo kalanjectl smoke && sudo kalanjectl cert
```

![Enrôlement](captures/26-enrolement-instance-locale.png)

**SMS pendant les coupures d’Internet (facultatif)** : branchez une clé 3G/4G ou un modem GSM (puce Orange ou Moov) avant
l’installation. Il est détecté automatiquement (`/dev/serial/by-id`, `/dev/ttyUSB0`, `/dev/ttyACM0`) ou désigné par
`--modem /dev/ttyUSB0`, puis transmis au conteneur sous `/dev/kalanje-modem`. Activez-le ensuite dans la console de l’instance :
**Canaux de communication › Modem GSM local** (voir [Canaux de communication](CANAUX_COMMUNICATION.md)). Pour ajouter un modem
plus tard : `sudo ./install.sh edge --modem /dev/ttyUSB0` (relance idempotente).

Le code d’enrôlement est à usage unique et valable 24 heures. L’installateur l’échange contre la configuration de l’instance :
identifiant, jeton de synchronisation et clé de chiffrement commune. Il détecte ensuite l’IP locale, attend la **première synchronisation**
et **active les mises à jour automatiques**. Réservez ensuite l’IP du mini-PC dans le routeur (bail DHCP fixe).

| Sur les postes de l’école | Adresse |
|---|---|
| Espace parents et élèves | `https://<IP du mini-PC>` |
| Console (direction, enseignants) | `https://<IP du mini-PC>:8443` |
| Certificat à installer une fois par poste | `http://<IP du mini-PC>/kalanje-racine.crt` |

- **Windows** : double-clic sur le certificat › *Installer* › *Ordinateur local* › *Autorités de certification racines de confiance*.
- **Android** : *Paramètres › Sécurité › Chiffrement › Installer un certificat › Certificat CA*.

**Remplacement ou vol du mini-PC** : dans la console, *Synchronisation › Révoquer* coupe l’instance immédiatement. *Réinstaller* fournit un nouveau code,
à utiliser avec la commande ci-dessus ou avec `sudo kalanjectl enroll KJ-…`.

## 7. Mises à jour

### Manuelles (recommandées sur le serveur central)

```bash
sudo kalanjectl update --check             # liste les nouveautés ; code 10 si une mise à jour est disponible
sudo kalanjectl update                     # dernière version du canal (stable par défaut)
sudo kalanjectl update --ref v1.3.0        # version précise
sudo kalanjectl update --channel main      # version de développement (préproduction)
sudo kalanjectl update --force             # réappliquer la version courante (réparation)
```

Déroulé d’une mise à jour :

1. récupération des versions (`git fetch`) ;
2. **sauvegarde chiffrée** ;
3. mémorisation de la version courante ;
4. installateur de la nouvelle version : code, images, migrations, redémarrage ;
5. **tests de fumée** ;
6. en cas d’échec à n’importe quelle étape, **retour automatique** au code précédent.

Équivalents : relancer l’installateur (`cd /opt/kalanje && sudo ./install.sh`, sans argument sur une installation existante),
ou `sudo git -C /opt/kalanje pull` suivi de `sudo ./install.sh`. Préférez toutefois `kalanjectl update`, qui fait la sauvegarde et le retour arrière.

### Automatiques

```bash
cd /opt/kalanje && sudo ./install.sh --auto-update        # activer (dimanche vers 03:30, canal stable)
cd /opt/kalanje && sudo ./install.sh --no-auto-update     # désactiver
systemctl list-timers kalanje-update.timer                # prochaine exécution
journalctl -u kalanje-update.service --since "7 days ago" # compte rendu
sudo systemctl start kalanje-update.service               # lancer maintenant
```

Une mise à jour automatique ne fait rien s’il n’y a rien de nouveau. Elle n’installe que des **versions publiées** (canal stable) et suit le même
déroulé : sauvegarde, tests et retour arrière automatique. Sans Internet, elle réessaie la semaine suivante.

### Retour arrière et historique

```bash
sudo kalanjectl rollback               # code et configuration de la version précédant la dernière mise à jour
sudo kalanjectl rollback --with-data   # … et données restaurées depuis la sauvegarde prise juste avant
sudo kalanjectl history                # installations, mises à jour, retours arrière, avec leur résultat
```

`--with-data` remplace les données saisies depuis la mise à jour. Ne l’utilisez que si une migration a rendu les données incompatibles.

## 8. Sauvegardes et restauration

```bash
sudo kalanjectl backup                                    # sauvegarde immédiate (aussi chaque nuit)
sudo ls -lh /var/backups/kalanje                          # db-…dump.enc, uploads-…tar.gz.enc, SHA256SUMS-…
sudo kalanjectl restore /var/backups/kalanje/db-AAAAMMJJ-HHMMSS.dump.enc /var/backups/kalanje/uploads-AAAAMMJJ-HHMMSS.tar.gz.enc
```

Chiffrement AES-256 avec `BACKUP_PASSPHRASE` (dans `.env` : **conservez-en une copie hors du serveur**), rétention de 30 jours.
Pour une copie hors site, configurez `rclone`, puis ajoutez `RCLONE_REMOTE=nom:chemin` dans `/opt/kalanje/.env`.

## 9. Exploitation : toutes les commandes `kalanjectl`

| Commande | Effet |
|---|---|
| `status` | Services, version, canal, dernière sauvegarde, certificat, synchronisation, disque |
| `doctor` | Diagnostic complet avec conseils |
| `update [--check] [--ref R] [--channel C] [--force]` | Mise à jour vérifiée, avec sauvegarde et retour arrière automatique |
| `rollback [--with-data] [--yes]` | Retour à la version précédente (et à ses données) |
| `history` | Historique des opérations |
| `backup` / `restore <db> [uploads]` | Sauvegarde chiffrée / restauration |
| `health [--repair]` | Contrôle rapide ; `--repair` redémarre ce qui ne répond pas (exécuté toutes les 5 minutes) |
| `smoke` | Tests de fumée |
| `logs [service] [-f]` | Journaux : `api`, `web`, `admin`, `caddy`, `db` |
| `restart [service]` · `stop` · `start` | Pilotage des services |
| `create-admin <email>` | Super-administrateur supplémentaire (serveur central) |
| `enroll <KJ-…>` · `cert` | Ré-enrôlement / certificat racine (instance locale) |
| `version` · `uninstall [--purge]` | Version / désinstallation (données conservées sauf `--purge`) |

## 10. SMS : passerelle et noms d’expéditeur

1. **Passerelle** : passez `--sms-url`, `--sms-token` et `--sms-sender` à l’installation. Plus tard, vous pouvez aussi renseigner `SMS_PROVIDER=http`, `SMS_HTTP_URL`,
   `SMS_HTTP_TOKEN` et `SMS_SENDER` dans `/opt/kalanje/.env`, puis lancer `sudo kalanjectl restart api`.
2. **Noms d’expéditeur des établissements** : chaque nom choisi dans *Personnalisation* crée une demande d’enregistrement.
   - Si le fournisseur propose une API, renseignez `SMS_SENDER_API_URL` et `SMS_SENDER_API_TOKEN` : les demandes sont transmises et les décisions relevées toutes les 15 minutes.
   - Sinon, l’école télécharge la **lettre pré-remplie** (PDF), puis le super-administrateur approuve dans *Expéditeurs SMS*.
   - **En attendant**, les SMS partent sous le nom de la plateforme, **signés du nom de l’école**.

Contrat attendu de l’API d’enregistrement :
- `POST <url>` avec `{sender, organisation, city, purpose, sample}` → `{reference, status}` ;
- `GET <url>/<reference>` → `{status: pending|approved|rejected, reason}`.

## 11. Domaines personnalisés des établissements

Rien à configurer sur le serveur. Dans *Personnalisation › Domaine personnalisé*, l’établissement ajoute son domaine, crée les enregistrements CNAME et TXT indiqués,
puis clique sur *Vérifier*. Le certificat HTTPS est émis automatiquement, **uniquement** pour un domaine vérifié.

## 12. Dépannage

| Symptôme | Commandes |
|---|---|
| L’installateur s’arrête sur le DNS | Créez les enregistrements affichés, attendez la propagation, relancez la même commande |
| « Port 80/443 occupé » | `sudo ss -ltnp 'sport = :80'`, puis arrêtez le service en cause (ex. `sudo systemctl disable --now apache2`) et relancez |
| Certificat HTTPS non émis | `sudo kalanjectl logs caddy` ; vérifiez le DNS et que les ports 80 et 443 sont ouverts chez l’hébergeur |
| L’API ne démarre pas | `sudo kalanjectl logs api` ; `sudo kalanjectl doctor` |
| « Modifications locales : code conservé » | `sudo git -C /opt/kalanje status`, puis `sudo git -C /opt/kalanje stash` et `sudo kalanjectl update` |
| Codes de double authentification refusés | Heure décalée : `sudo timedatectl set-ntp true && timedatectl` |
| Disque plein | `sudo docker system prune -af` ; contrôlez `/var/backups/kalanje` |
| Mise à jour ratée après migration | `sudo kalanjectl rollback --with-data` |
| N’importe quel échec | Relancez l’installateur : il reprend où il s’était arrêté. Journal : `/var/log/kalanje-install.log` |

## 13. Publier une version

```bash
git checkout main && git pull
git tag -a v1.3.0 -m "Kalanjɛ 1.3.0"
git push origin v1.3.0
```

La chaîne GitHub *Publication* construit les images `kalanje-api`, `kalanje-web` et `kalanje-admin` pour x86 et ARM, avec SBOM et provenance, et les publie sur
`ghcr.io/optimiumnexusllc`. Elle crée ensuite la release avec `install.sh`, `kalanjectl` et leurs sommes de contrôle.
Les installations sur le canal stable la proposent aussitôt (`kalanjectl update --check`) et l’appliquent le dimanche suivant si les mises à jour
automatiques sont activées.

Chaque modification de `main` est validée par la CI :
- tests de l’API ;
- analyse des scripts et test du cycle git de l’installateur ;
- serveur web Caddy, central et local ;
- **cycle de vie complet sur une machine vierge** : clonage, installation, nouvelle version publiée, détection, mise à jour, retour arrière, réexécution
  sans perte de secrets ni de données, mise à jour automatique par le timer.

## 14. Application mobile

```bash
cd apps/mobile
npm ci
# app.json → expo.extra.apiUrl = "https://api.kalanje.com/api"
npx eas-cli@latest login
npx eas-cli@latest init                                        # reporter l'identifiant dans expo.extra.eas.projectId
npx eas-cli@latest build --platform android --profile production   # .aab pour Google Play
```

La marque (couleurs, nom, logo) suit l’établissement de l’enfant consulté et change **en direct**, sans republier l’application.

## 15. Désinstallation

```bash
sudo kalanjectl uninstall           # arrête et retire les services ; données, sauvegardes et code conservés
sudo kalanjectl uninstall --purge   # supprime aussi les données (les sauvegardes de /var/backups/kalanje restent)
```

## 16. Fichiers et emplacements

| Emplacement | Contenu |
|---|---|
| `/opt/kalanje` | Dépôt git de la plateforme (code, `install.sh`, `ops/`) |
| `/opt/kalanje/.env` | Secrets et paramètres (600, root) |
| `/etc/kalanje.conf` | Mode, répertoire, canal, mises à jour automatiques, images, dépôt |
| `/var/lib/kalanje/history.log` · `previous` | Historique ; version à restaurer par `rollback` |
| `/var/backups/kalanje` | Sauvegardes chiffrées |
| `/var/log/kalanje-install.log` · `/var/log/kalanje-ops.log` | Journaux de l’installateur et de `kalanjectl` (tâches planifiées : `journalctl -u 'kalanje-*'`) |
| `/root/kalanje-identifiants.txt` | Identifiants initiaux (à supprimer après la première connexion) |
| `/etc/systemd/system/kalanje*.{service,timer}` | Démarrage, sauvegarde, surveillance, mises à jour |
| Volumes Docker `kalanje_pgdata`, `kalanje_uploads`, `kalanje_caddy_data` | Base, fichiers joints, certificats |

## 17. Dépôt GitHub

Dans *Settings*, activez :
- la protection de la branche `main` (revue et CI obligatoires) ;
- *Secret scanning* et *Push protection* ;
- *Dependabot alerts* ;
- *Private vulnerability reporting*.
