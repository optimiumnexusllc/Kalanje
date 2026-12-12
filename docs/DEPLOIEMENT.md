# Déploiement et mise en service de Kalanjɛ

Toute la mise en service est automatisée par **un installateur tout-en-un** (`install.sh`) et un outil d’exploitation
(`kalanjectl`). Une commande installe un serveur prêt pour la production ; le relancer le met à jour sans toucher aux secrets
ni aux données.

| Cible | Commande | Durée |
|---|---|---|
| Serveur central (VPS) | `curl -fsSL …/install.sh \| sudo bash -s -- central --domain … --email … --admin …` | 5 à 15 min |
| Instance locale d’un établissement | commande copiée depuis la console (Synchronisation › Enrôler) | 5 à 15 min |
| Mise à jour | `sudo kalanjectl update` (ou `--ref v1.2.0`) | 2 à 10 min |
| Application mobile | `npx eas-cli build -p android` | — |

## A. Serveur central (VPS)

**Prérequis** : Ubuntu 22.04/24.04 ou Debian 12, 4 Go de mémoire, 40 Go de disque, ports 80 et 443 ouverts,
un nom de domaine. Hébergement conseillé : un VPS en Afrique de l’Ouest ou en Europe proche (latence faible depuis Bamako).

### 1. DNS (une seule fois)

Chez votre fournisseur de domaine, faites pointer vers l’adresse IP du VPS (type A, TTL 300) :

| Nom | Rôle |
|---|---|
| `kalanje.com` | portail des parents |
| `admin.kalanje.com` | console d’administration |
| `api.kalanje.com` | API (application mobile, instances locales) |
| `parents.kalanje.com` | portail des parents |
| `*.kalanje.com` | un environnement par établissement (`lycee-excellence.kalanje.com`…) |

L’installateur **vérifie ces enregistrements** avant d’aller plus loin et affiche, s’il en manque, la liste exacte à créer.

### 2. Installation

```bash
curl -fsSL https://raw.githubusercontent.com/optimiumnexusllc/Kalanje/main/install.sh | sudo bash -s -- central \
  --domain kalanje.com --email ops@kalanje.com --admin admin@kalanje.com \
  --sms-url https://passerelle-sms.example/api/send --sms-token '…' --sms-sender Kalanje \
  --harden --ssh-user deploy
```

Déroulé automatique :

1. **Contrôles** : système, architecture (x86 ou ARM), mémoire, disque, ports, DNS.
2. **Paquets** : Docker et Compose depuis le dépôt officiel, heure synchronisée (NTP, indispensable à la double authentification).
3. **Durcissement** (`--harden`) : pare-feu, SSH par clé uniquement, fail2ban, mises à jour de sécurité automatiques, protections du noyau.
4. **Code** de la version demandée (`--ref main` par défaut, ou une étiquette `v1.2.0`).
5. **Secrets** générés aléatoirement dans `/opt/kalanje/.env` (droits 600), **jamais affichés** et **jamais régénérés** lors d’une réexécution.
6. **Images** : téléchargées depuis `ghcr.io/optimiumnexusllc` si elles sont publiées pour cette version, sinon compilées sur place.
7. **Démarrage** : base de données (rôle applicatif restreint), API (migrations automatiques), console, portail, Caddy (certificats Let’s Encrypt).
8. **Super-administrateur** créé avec un mot de passe provisoire, enregistré dans `/root/kalanje-identifiants.txt` (root uniquement).
9. **Exploitation** : commande `kalanjectl`, démarrage au boot, **sauvegarde chiffrée quotidienne**, **surveillance avec redémarrage automatique** toutes les 5 minutes, rotation des journaux.
10. **Tests de fumée** : API, console, portail, thème, HSTS, CSP, API protégée, certificat.

Toutes les options : `install.sh --help`. Simulation sans rien modifier : ajoutez `--dry-run`.
Préproduction sans domaine public : `--tls internal` (autorité de certification interne).

### 3. Après l’installation

1. Connectez-vous à `https://admin.<domaine>` avec les identifiants initiaux, changez le mot de passe, activez la double authentification,
   puis supprimez le fichier : `shred -u /root/kalanje-identifiants.txt`.
2. Créez les établissements (*Établissements*), puis leur marque (*Personnalisation*).
3. **Images publiques** (une fois, après la première publication) : sur GitHub, *Packages › kalanje-api / web / admin › Package settings ›
   Change visibility › Public*. Sinon l’installateur compile les images sur place (plus long, mais sans conséquence).

## B. Instance locale (établissement)

Un mini-PC dans l’établissement fait tourner toute la plateforme sur le réseau de l’école, **même sans Internet**, et se synchronise
avec le serveur central dès que la connexion revient.

**Matériel conseillé** : mini-PC x86 ou ARM 64 bits, 8 Go de mémoire, SSD de 256 Go, câble Ethernet, **onduleur**.
Système : Ubuntu Server 24.04 ou Debian 12.

### Installation (5 minutes de travail humain)

1. Dans la console du serveur central : *Synchronisation › Enrôler une instance locale*, donnez-lui un nom.
2. La console affiche une **commande prête à copier**, contenant un **code d’enrôlement à usage unique** (valable 24 h) :
   ```bash
   curl -fsSL https://raw.githubusercontent.com/optimiumnexusllc/Kalanje/main/install.sh | sudo bash -s -- \
     edge --central https://api.kalanje.com --code KJ-XXXX-XXXX-XXXX-XXXX
   ```
   ![Enrôlement](captures/26-enrolement-instance-locale.png)
3. Exécutez-la sur le mini-PC. L’installateur échange le code contre la configuration (identifiant, jeton de synchronisation,
   clé de chiffrement commune), détecte l’adresse IP locale, génère les secrets locaux, démarre la plateforme, attend la
   **première synchronisation** et installe sauvegardes et surveillance.
4. Réservez l’adresse IP du mini-PC dans le routeur (bail DHCP fixe).

### Sur les postes de l’école

| Usage | Adresse |
|---|---|
| Espace parents et élèves | `https://<IP du mini-PC>` |
| Console (direction, enseignants) | `https://<IP du mini-PC>:8443` |
| Certificat à installer une fois par poste | `http://<IP du mini-PC>/kalanje-racine.crt` |

Windows : double-clic sur le certificat › *Installer* › *Ordinateur local* › *Autorités de certification racines de confiance*.
Android : *Paramètres › Sécurité › Chiffrement › Installer un certificat › Certificat CA*.

### Remplacement ou vol du mini-PC

Dans la console : *Synchronisation* › révoquez l’instance (elle est coupée immédiatement), ou cliquez **Réinstaller** pour obtenir
un nouveau code d’enrôlement ; l’ancien jeton est invalidé dès que le nouveau code est utilisé.

## C. Exploitation au quotidien : `kalanjectl`

| Commande | Effet |
|---|---|
| `kalanjectl status` | Services, version, dernière sauvegarde, certificat, synchronisation, disque |
| `kalanjectl doctor` | Diagnostic complet avec conseils (DNS, certificat, heure, disque, mémoire, sauvegardes, SMS…) |
| `kalanjectl update [--ref v1.2.0]` | Sauvegarde préalable → mise à jour → tests ; **retour arrière automatique** si les tests échouent |
| `kalanjectl backup` / `restore <fichier>` | Sauvegarde chiffrée AES-256 (base + fichiers) / restauration |
| `kalanjectl health [--repair]` | Contrôle rapide ; `--repair` redémarre ce qui ne répond pas (exécuté toutes les 5 min) |
| `kalanjectl smoke` | Tests de fumée |
| `kalanjectl logs api -f` | Journaux d’un service |
| `kalanjectl create-admin <email>` | Nouveau super-administrateur |
| `kalanjectl enroll <KJ-…>` / `cert` | Ré-enrôler l’instance locale / certificat racine de l’école |
| `kalanjectl uninstall [--purge]` | Désinstallation (données conservées sauf `--purge`) |

Sauvegardes : `/var/backups/kalanje`, 30 jours de rétention, copie hors site possible avec `RCLONE_REMOTE` dans `.env`.

## D. SMS : passerelle et noms d’expéditeur

1. **Passerelle** : `--sms-url`, `--sms-token`, `--sms-sender` à l’installation (ou `SMS_PROVIDER=http`, `SMS_HTTP_URL`, `SMS_HTTP_TOKEN`,
   `SMS_SENDER` dans `.env`, puis `kalanjectl restart api`). Le nom `SMS_SENDER` est celui déjà enregistré chez votre fournisseur.
2. **Noms d’expéditeur des établissements** : quand une école choisit son nom (*Personnalisation › SMS et e-mails*), une **demande
   d’enregistrement** est créée automatiquement.
   - Si le fournisseur propose une API d’enregistrement, renseignez `SMS_SENDER_API_URL` (et `SMS_SENDER_API_TOKEN`) : les demandes lui sont
     **transmises automatiquement** et ses décisions relevées toutes les 15 minutes.
   - Sinon, l’école télécharge la **lettre de demande pré-remplie** (PDF), le fournisseur l’enregistre, puis le super-administrateur
     l’approuve dans *Expéditeurs SMS*.
   - **En attendant**, les SMS de l’école partent sous le nom de la plateforme et sont **signés automatiquement du nom de l’école** :
     aucun SMS bloqué, aucun SMS anonyme. Dès l’approbation, le nouveau nom est utilisé, sans redémarrage.

Contrat de l’API d’enregistrement attendu (à adapter par un petit connecteur si le fournisseur diffère) :
`POST <url>` `{sender, organisation, city, purpose, sample}` → `{reference, status}` ;
`GET <url>/<reference>` → `{status: pending|approved|rejected, reason}`.

## E. Domaines personnalisés des établissements

Rien à configurer sur le serveur : l’établissement ajoute son domaine dans *Personnalisation › Domaine personnalisé*, crée les
enregistrements CNAME et TXT indiqués, clique sur *Vérifier*. Le certificat HTTPS est émis automatiquement à la première visite,
**uniquement** pour un domaine vérifié. Ce comportement est testé de bout en bout à chaque modification (`ops/test-caddy.sh`).

## F. Publication d’une version

```bash
git tag v1.2.0 && git push origin v1.2.0
```

La chaîne GitHub publie les images `kalanje-api`, `kalanje-web`, `kalanje-admin` (x86 et ARM, avec SBOM et provenance) sur
`ghcr.io/optimiumnexusllc`, puis une release avec l’installateur et ses sommes de contrôle. Chaque modification de `main` est
validée par la CI : tests de l’API, analyse statique des scripts, Caddy (central et local), et **installation complète de bout en bout
sur une machine vierge, exécutée deux fois** pour prouver qu’une réinstallation ne perd ni secret ni donnée.

## G. Application mobile

```bash
cd apps/mobile
# app.json → expo.extra.apiUrl = "https://api.kalanje.com/api"
npx eas-cli@latest login && npx eas-cli@latest init     # reporter l'identifiant dans expo.extra.eas.projectId
npx eas-cli@latest build --platform android --profile production   # .aab pour Google Play
```

La marque (couleurs, nom, logo) n’est pas figée dans l’application : elle suit l’établissement de l’enfant consulté et change
**en direct**, sans republier l’application.

## H. Dépôt GitHub

Dans *Settings* : protection de la branche `main` (revue et CI obligatoires), *Secret scanning* et *Push protection*,
*Dependabot alerts*, *Private vulnerability reporting*.
