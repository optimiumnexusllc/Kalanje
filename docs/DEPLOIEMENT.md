# Déploiement de Kalanje

## A. Serveur central (VPS)

**Recommandation** : Ubuntu 24.04, 4 vCPU, 8 Go de RAM et 160 Go SSD pour démarrer (jusqu'à environ 50 établissements). Choisissez un hébergeur proche de l'Afrique de l'Ouest pour limiter la latence (par exemple un centre de données en Europe de l'Ouest).

### 1. DNS
Chez votre bureau d'enregistrement (domaine `kalanje.com`), créez :

| Type | Nom | Valeur |
|---|---|---|
| A | `@` | IP du VPS |
| A | `*` | IP du VPS (sous-domaines des établissements, `admin`, `api`, `parents`) |

### 2. Durcissement du VPS
```bash
adduser deploy && usermod -aG sudo deploy        # puis copier votre clé SSH dans /home/deploy/.ssh/authorized_keys
git clone https://github.com/<votre-compte>/kalanje.git /opt/kalanje
sudo /opt/kalanje/ops/harden-vps.sh deploy 22
```

### 3. Configuration et démarrage
```bash
cd /opt/kalanje
cp .env.example .env && chmod 600 .env
# Générez chaque secret :
openssl rand -base64 48   # DB_ADMIN_PASSWORD, DB_APP_PASSWORD, JWT_SECRET, JWT_REFRESH_SECRET, BACKUP_PASSPHRASE
openssl rand -base64 32   # ENCRYPTION_KEY (à conserver précieusement : identique sur chaque instance locale)
nano .env
docker compose up -d --build
docker compose logs -f api    # « API Kalanje démarrée »
```
Les migrations (schéma, RLS, triggers) s'appliquent automatiquement au démarrage.

### 4. Premier super-administrateur
```bash
docker compose exec api node dist/cli/create-super-admin.js admin@kalanje.com "Prénom" "NOM"
```
Connectez-vous sur `https://admin.kalanje.com`. Le changement de mot de passe et l'activation de la double authentification sont alors imposés.

### 5. Créer un établissement
Dans la console, ouvrez *Établissements* puis *Nouvel établissement*, et choisissez le type (lycée, franco-arabe, centre de formation…). L'environnement complet est créé (année, périodes, matières), ainsi que le compte du chef d'établissement. Son portail est accessible à `https://<identifiant>.kalanje.com`.

### 6. Sauvegardes
```bash
crontab -e
15 2 * * * cd /opt/kalanje && ops/backup.sh >> /var/log/kalanje-backup.log 2>&1
```
Pour la copie hors site, configurez `rclone` et définissez `RCLONE_REMOTE` dans `.env`. **Testez une restauration chaque trimestre** avec `ops/restore.sh`.

---

## B. Instance locale (établissement)

### Matériel conseillé
- Mini-PC : Intel N100 (ou mieux), 8 Go de RAM, SSD de 256 Go.
- **Onduleur** (indispensable compte tenu des coupures d'électricité).
- Routeur Wi-Fi de l'école. L'adresse IP du mini-PC doit être fixe (réservation DHCP).
- Connexion Internet quelconque (4G, ADSL, fibre) : elle sert uniquement à la synchronisation, elle peut être intermittente.

### Installation
1. Installez Ubuntu Server 24.04, si possible avec chiffrement du disque (option LUKS de l'installateur).
2. Dans la console du **serveur central**, connecté en chef d'établissement : *Synchronisation* puis *Enrôler une instance locale*. Copiez la configuration affichée : elle n'est montrée qu'une fois.
3. Sur le mini-PC :
```bash
git clone https://github.com/<votre-compte>/kalanje.git /opt/kalanje && cd /opt/kalanje
ops/install-edge.sh              # 1er passage : crée .env avec des secrets aléatoires
nano .env                        # coller NODE_ID, SYNC_TOKEN, CENTRAL_URL ; ENCRYPTION_KEY = celle du central ; EDGE_IP
ops/install-edge.sh              # 2e passage : démarre, programme la sauvegarde nocturne
```
4. L'instance télécharge automatiquement les données de l'établissement (quelques minutes).
5. **Certificat** : installez `kalanje-racine.crt` (généré dans `/opt/kalanje`) comme autorité de confiance sur les postes de l'école.
   - Windows : double-clic sur le fichier, *Installer le certificat*, *Ordinateur local*, puis *Autorités de certification racines de confiance*.
   - Android : *Paramètres*, *Sécurité*, *Installer un certificat*.

### Utilisation dans l'établissement
| Service | Adresse |
|---|---|
| Console (direction, secrétariat, enseignants) | `https://<EDGE_IP>:8443` |
| Portail parents et élèves | `https://<EDGE_IP>` |

L'état de la connexion, les modifications en attente et les conflits sont visibles dans *Synchronisation*. Les parents continuent d'utiliser l'application mobile ou `https://<école>.kalanje.com`, et les données saisies à l'école leur parviennent dès la synchronisation suivante.

### En cas de vol ou de remplacement du mini-PC
Sur le serveur central, ouvrez *Synchronisation*, puis révoquez l'instance (corbeille). Enrôlez ensuite la nouvelle machine : elle se resynchronise intégralement.

---

## C. Application mobile
```bash
cd apps/mobile
# app.json → expo.extra.apiUrl = "https://api.kalanje.com/api"
npx eas-cli@latest login && npx eas-cli@latest init     # reporter l'identifiant dans expo.extra.eas.projectId
npx eas-cli@latest build --platform android --profile production   # .aab pour Google Play
```

## D. Dépôt GitHub
```bash
cd kalanje
git init -b main && git add . && git commit -m "Kalanje 1.0"
git remote add origin git@github.com:<votre-compte>/kalanje.git && git push -u origin main
```
Activez ensuite, dans *Settings* :
- protection de la branche `main` (revue et CI obligatoires) ;
- *Secret scanning* et *Push protection* ;
- *Dependabot alerts* ;
- *Private vulnerability reporting*.
