# Architecture de Kalanje

## Vue d'ensemble : un serveur central, des instances locales

```
                         ┌──────────────────────── VPS (serveur central) ────────────────────────┐
  Parents (4G)  ───────► │  Caddy (HTTPS, *.kalanje.com)                                         │
  App mobile    ───────► │    ├─ parents / <école>.kalanje.com → portail parents                 │
  Direction     ───────► │    ├─ admin.kalanje.com            → console d'administration          │
  (à distance)           │    └─ api.kalanje.com              → API (Node.js)                     │
                         │                                         │  rôle restreint + RLS          │
                         │                                         ▼                                │
                         │  PostgreSQL 16 : toutes les écoles, cloisonnées ligne par ligne          │
                         │  Dispatcher : push, SMS, e-mails (y compris ceux saisis hors connexion)  │
                         └────────────────────────────▲─────────────────────────────────────────────┘
                                                      │ HTTPS + jeton d'instance
                                                      │ (push / pull dès qu'Internet est disponible)
         ┌──────────── Établissement A ───────────────┴───┐   ┌──────── Établissement B ────────┐
         │ Mini-PC (instance locale, docker compose)      │   │  (sans instance locale :        │
         │  Caddy (HTTPS interne) · API · PostgreSQL      │   │   travaille directement sur     │
         │  ▲  console + portail sur le Wi-Fi de l'école  │   │   le serveur central)           │
         │  │  fonctionne SANS Internet                   │   └─────────────────────────────────┘
         │  Secrétariat, enseignants, salle informatique  │
         └────────────────────────────────────────────────┘
```

Chaque établissement choisit son mode :
- **En ligne** : il utilise directement le serveur central (aucun matériel sur place) ;
- **Hybride** : un mini-PC installé dans l'établissement sert la console et le portail sur le réseau local.
  Tout fonctionne pendant les coupures Internet, et les données se synchronisent automatiquement au retour de la connexion.

## Multi-établissements (multi-tenant)

| Niveau | Mécanisme |
|---|---|
| Données | Chaque ligne porte `school_id`. Sur les tables enfants (notes, devoirs, messages…), une fonction déclenchée automatiquement à l'écriture le renseigne à partir de la ligne parente. |
| Base | **Row-Level Security PostgreSQL** (`FORCE`) sur 25 tables. Chaque requête HTTP s'exécute dans une transaction où l'API pose `app.tenant_ids`, `app.role` et `app.user_id`, et la base filtre chaque ligne lue ou écrite. |
| Application | Les contrôles d'accès fins restent dans le code : le parent voit seulement ses enfants, l'enseignant seulement ses classes. |
| Environnement | Chaque établissement a un type (fondamental, lycée, franco-arabe/médersa, centre de formation, supérieur, préscolaire, complexe) qui fixe le barème (/10 ou /20), le découpage en trimestres ou semestres, les libellés (élève/apprenant, classe/promotion), les matières du programme (avec intitulés arabes), les langues, les modules actifs, la couleur et l'adresse `slug.kalanje.com`. |

## Marque blanche

Le thème effectif d'un établissement est calculé par le serveur en fusionnant trois niveaux : valeurs Kalanjɛ, marque de la plateforme,
marque de l'établissement (dans la limite des droits accordés par la plateforme). Il est servi par `GET /api/public/theme`
(palette de 11 nuances, contrastes vérifiés, URL des images) et traduit côté interface en variables CSS (`--color-brand-*`,
`--radius-*`, `--spacing`, `--font-sans`…) consommées par Tailwind. Le même thème pilote les PDF (en-tête, logo, signature, cachet),
les SMS (expéditeur, signature), les e-mails, le manifeste PWA et l'application mobile. Les tables `brandings`, `branding_history`,
`brand_assets` et `custom_domains` sont cloisonnées par RLS et synchronisées vers les instances locales. Détails : [MARQUE_BLANCHE.md](MARQUE_BLANCHE.md).

## Synchronisation hybride

1. **Capture** : une fonction déclenchée par PostgreSQL inscrit chaque écriture de 25 tables métier dans `sync_log` (ligne complète, horodatage, nœud d'origine). Le code applicatif n'a rien à faire de plus.
2. **Envoi** (instance locale → central) : l'instance transmet ses propres changements.
   - Le central vérifie que chacun reste dans le périmètre de l'établissement de l'instance : pas d'autre école, pas de super-admin, pas d'usurpation d'origine.
   - Il les applique en mode réplication.
3. **Réception** (central → instance locale) : l'instance reçoit les changements de son établissement venus d'ailleurs (parents depuis leur téléphone, direction à distance), jamais les siens.
4. **Résolution** : la dernière écriture l'emporte, ligne par ligne. Les colonnes propres à chaque nœud (dernière connexion, compteur d'échecs, envoi des notifications) ne sont jamais écrasées.
5. **Conflits** : un changement impossible à appliquer (doublon de matricule créé des deux côtés…) est consigné et arbitré dans la console (*Synchronisation → Conflits*).
6. **Fichiers** : les pièces jointes transitent à part, par contenu binaire authentifié.
7. **Notifications** : saisies hors connexion, elles sont envoyées (push, SMS, e-mail) par le central dès réception.
8. **Identifiants** : toutes les clés sont des UUID, donc deux nœuds ne créent jamais la même clé. Les numéros de reçu portent le préfixe du nœud.

L'amorçage d'une nouvelle instance est automatique : à son premier démarrage, elle reçoit toutes les données de son établissement, et seulement celles-ci.

## Composants

| Dossier | Rôle | Technologies |
|---|---|---|
| `apps/backend` | API, sécurité, synchronisation, PDF, notifications | Node.js 22, Express 5, TypeScript, Drizzle ORM, PostgreSQL 16, Zod |
| `apps/admin` | Console (direction, scolarité, enseignants, super-admin) | React 19, Vite, TanStack Query, Tailwind CSS 4 |
| `apps/web` | Portail parents (PWA installable, hors connexion) | React 19, Vite |
| `apps/mobile` | Application Android/iOS des parents | Expo SDK 58, React Native, Expo Router |
| `infra/` | Caddy (HTTPS), initialisation des rôles PostgreSQL, nginx | |
| `ops/` | Sauvegardes chiffrées, restauration, durcissement du VPS, installation d'une instance locale | Bash |

## Schéma de données (principales tables)

`schools` · `users` · `academic_years` · `periods` · `classes` · `subjects` · `class_subjects` · `students` ·
`guardianships` · `assessments` · `grades` · `report_comments` · `homework` · `resources` · `files` ·
`timetable_slots` · `attendance` · `announcements` · `announcement_reads` · `conversations` · `messages` ·
`notifications` · `fee_items` · `payments` · `audit_logs` · `sync_log` · `sync_state` · `sync_nodes` · `sync_conflicts`
