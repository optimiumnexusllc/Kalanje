# Kalanjɛ — l'école, les parents et les élèves, ensemble

**Plateforme scolaire hybride et multi-établissements pour le Mali.** Elle s'adresse aux écoles fondamentales, lycées, écoles franco-arabes et médersas, centres de formation professionnelle et instituts. Elle fonctionne **avec ou sans Internet**.

> **Kalanjɛ** (prononcer « ka-lan-djè ») : en bambara, *kalan* (l'étude, l'école) + *jɛ* (l'union, se réunir), soit « l'union pour l'étude ».
> La plateforme réunit l'établissement, les parents et les élèves autour de la réussite de chaque enfant.

| Module | Dossier | Pour qui |
|---|---|---|
| API sécurisée, synchronisation | `apps/backend` | — |
| Console d'administration | `apps/admin` | Direction, scolarité, enseignants, super-admin |
| Portail web (PWA) | `apps/web` | Parents (téléphone, ordinateur) |
| Application mobile | `apps/mobile` | Parents (Android, iOS) |
| Déploiement et exploitation | `docker-compose*.yml`, `infra/`, `ops/` | Équipe technique |

Documentation : [Cahier des charges](docs/CAHIER_DES_CHARGES.md) · [Architecture](docs/ARCHITECTURE.md) · [Sécurité](docs/SECURITE.md) · [Déploiement](docs/DEPLOIEMENT.md)

## Ce qui distingue Kalanje

- **Hybride** : un mini-PC dans l'établissement fait tourner toute la plateforme sur le réseau de l'école pendant les coupures. Les données se synchronisent automatiquement avec le serveur central au retour de la connexion, et les conflits sont arbitrés dans la console.
- **Multi-établissements** : chaque école a son environnement complet, avec son type (barème /10 ou /20, trimestres ou semestres, élèves ou apprenants), ses matières (bilingues français/arabe pour les médersas), sa couleur et son adresse `ecole.kalanje.com`. Les données sont cloisonnées **dans la base elle-même** (Row-Level Security).
- **Un compte pour toute la famille** : un parent suit tous ses enfants, même inscrits dans plusieurs établissements.
- **Sécurité de niveau entreprise** :
  - double authentification ;
  - révocation instantanée des sessions et détection de vol de jeton ;
  - journal d'audit infalsifiable (chaîne SHA-256) ;
  - fichiers contrôlés à l'octet près ;
  - secrets chiffrés au repos ;
  - conteneurs durcis et sauvegardes chiffrées.
- **Mobile money** : paiements Orange Money, Moov Money, Wave et Sama Money enregistrés, avec reçus PDF.

## Fonctionnalités

**Parents** : vue familiale, notes et moyennes, rang, bulletins PDF, devoirs de la semaine, exercices et corrigés, emploi du temps, absences avec justification en ligne (photo du certificat), frais et reçus, annonces, messagerie avec les enseignants, notifications push, SMS ou e-mail.

**Enseignants** : évaluations, saisie rapide ou import CSV des notes, publication avec notification des familles, appel par séance, devoirs et ressources, messagerie.

**Administration** :
- tableau de bord, élèves (import CSV avec rattachement automatique des fratries), classes, matières et coefficients, emploi du temps ;
- résultats et bulletins, passage de classe ;
- frais et recouvrement ;
- annonces ciblées ;
- journal d'audit vérifiable, synchronisation et enrôlement des instances locales.

## Démarrage (développement)

Prérequis : Node.js 22+ et PostgreSQL 16.

```bash
# Base : un rôle propriétaire et un rôle applicatif restreint (soumis à la RLS)
psql -U postgres -c "CREATE ROLE kalanje LOGIN SUPERUSER PASSWORD 'kalanje';" \
                 -c "CREATE ROLE kalanje_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD 'app_dev_password';" \
                 -c "CREATE DATABASE kalanje OWNER kalanje;"

npm run install:all
cp apps/backend/.env.example apps/backend/.env    # valeurs de développement à ajuster
npm run db:migrate && npm run db:seed
npm run dev:api      # http://localhost:4000/api
npm run dev:web      # portail parents  http://localhost:5173
npm run dev:admin    # console          http://localhost:5174
```

### Comptes de démonstration

| Profil | Identifiant | Mot de passe |
|---|---|---|
| Super-admin | `admin@kalanje.com` | `Admin@2026` |
| Direction — Lycée L'Excellence | `direction@lycee-excellence.ml` | `Direction@2026` |
| Direction — Médersa Nour Al-Ilm | `direction@medersa-nour.ml` | `Direction@2026` |
| Direction — CFP Sabati | `direction@cfp-sabati.ml` | `Direction@2026` |
| Enseignant | `+22370000001` | `Prof@2026` |
| **Parent : 3 enfants dans 2 écoles** | `+22376123456` | `Parent@2026` |

### Tests

```bash
createdb -U kalanje kalanje_test && createdb -U kalanje kalanje_edge_test
npm test    # 41 tests : fonctionnels, sécurité (RLS, MFA, jetons, fichiers, audit), synchronisation sur deux bases
```

### Essayer le mode hybride en local
1. Dans la console, ouvrez *Synchronisation* puis *Enrôler une instance locale*, et copiez la configuration.
2. Lancez une seconde API sur une autre base avec cette configuration (`NODE_ROLE=edge`, `PORT=4100`).
3. Arrêtez l'API centrale, saisissez un appel sur l'instance locale, puis redémarrez le central : les données remontent seules.

## Production

- **Serveur central** : `docker compose up -d --build` (HTTPS automatique, sous-domaine par établissement).
- **Instance locale** : `ops/install-edge.sh`.

Toute la procédure est dans [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md).

## Licence

Propriétaire. Tous droits réservés. Voir [LICENSE](LICENSE) et [SECURITY.md](SECURITY.md).
