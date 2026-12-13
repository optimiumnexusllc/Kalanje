<div align="center">

<img src="docs/captures/00-kalanje.png" alt="Kalanjɛ — console d’administration et portail des parents" width="100%">

# Kalanjɛ

**L’école, les parents et les élèves, ensemble.**

La plateforme scolaire **hybride** et **multi-établissements** pensée pour le Mali : écoles fondamentales,
lycées, écoles franco-arabes et médersas, centres de formation professionnelle, instituts.

[![CI](https://github.com/optimiumnexusllc/Kalanje/actions/workflows/ci.yml/badge.svg)](https://github.com/optimiumnexusllc/Kalanje/actions/workflows/ci.yml)
[![CodeQL](https://github.com/optimiumnexusllc/Kalanje/actions/workflows/codeql.yml/badge.svg)](https://github.com/optimiumnexusllc/Kalanje/actions/workflows/codeql.yml)
![Tests](https://img.shields.io/badge/tests-115%20réussis-047857)
![Mobile money](https://img.shields.io/badge/paiement-Orange%20Money%20·%20Moov%20·%20Wave-ff7900)
![Installation](https://img.shields.io/badge/installation-une%20commande-0f766e)
![Marque blanche](https://img.shields.io/badge/marque-blanche-3730a3)
![Licence](https://img.shields.io/badge/licence-propriétaire-8a6510)
![Fait pour le Mali](https://img.shields.io/badge/fait%20pour-le%20Mali-d4a017)

[Fonctionnalités](#-fonctionnalités) · [Paiement en ligne](#-paiement-mobile-money-en-ligne) · [Bulletins FR/AR](#-bulletins-bilingues-français--arabe) · [Canaux](#-canaux-de-communication--sms-whatsapp-telegram-signal) · [Espace élève](#-espace-élève--étudiant--apprenant) · [Marque blanche](#-marque-blanche) · [Captures](#-captures-décran) · [Architecture](#-architecture) · [Sécurité](#-sécurité) · [Démarrage](#-démarrage-rapide) · [Documentation](#-documentation)

</div>

---

> **Kalanjɛ** (prononcer « ka-lan-djè ») associe deux mots bambara : *kalan*, l’étude ou l’école, et *jɛ*, l’union ou le fait de se réunir.
> Le nom signifie donc **« l’union pour l’étude »** : l’établissement, les parents et les élèves réunis autour de la réussite de chaque enfant.

## ✨ Pourquoi Kalanjɛ

| | |
|---|---|
| 🌍 **Conçue pour le Mali** | Notation sur 10 ou sur 20 selon le cycle, trimestres ou semestres, matières bilingues français/arabe pour les médersas, FCFA, Orange Money, Moov Money, Wave et Sama Money, SMS pour les familles sans smartphone. |
| 📶 **Fonctionne sans Internet** | Un mini-PC installé dans l’établissement fait tourner toute la plateforme sur le réseau de l’école. La synchronisation avec le serveur central se fait toute seule dès que la connexion revient. |
| 🏫 **Un environnement par établissement** | Chaque école a son type, ses libellés (élève ou apprenant, classe ou promotion), ses modules, sa couleur et son adresse `ecole.kalanje.com`. Ses données sont cloisonnées **dans la base elle-même**. |
| 👨‍👩‍👧 **Un compte pour toute la famille** | Un parent suit tous ses enfants, même inscrits dans des établissements différents, et passe de l’un à l’autre en un geste. |
| 🎨 **Marque blanche intégrale** | Nom, couleurs, polices, logos, page de connexion, bulletins, reçus, SMS, application installable et domaine propre : chaque établissement, réseau ou revendeur présente la plateforme **sous sa propre marque**. |
| 💳 **Paiement mobile money en ligne** | Orange Money, Moov Money, Wave, Sama Money et cartes bancaires, directement ou via CinetPay, PayDunya et Flutterwave. Chaque paiement est vérifié auprès de l’opérateur avant l’émission automatique du reçu. |
| 📡 **Les familles prévenues, même sans Internet** | SMS par fournisseur, **modem GSM** ou téléphone Android branché sur le réseau de l’école, WhatsApp, Telegram et Signal, en cascade. Pendant une coupure, l’instance locale relaie elle-même les urgences. |
| 🎒 **Un espace pour chaque élève** | Cours en ligne, exercices corrigés automatiquement, auto-évaluation par compétence, notes et emploi du temps : un espace élève, étudiant ou apprenant entièrement paramétrable. |
| 🔐 **Sécurité de niveau entreprise** | Row-Level Security PostgreSQL, double authentification, révocation instantanée, détection de vol de jeton, journal d’audit infalsifiable. |

## 🧩 Fonctionnalités

<table>
<tr><th>👨‍👩‍👧 Parents</th><th>🎒 Élèves</th><th>👩‍🏫 Enseignants</th><th>🏛️ Administration</th></tr>
<tr valign="top"><td>

- Vue familiale de tous les enfants
- Notes, moyennes, rang, appréciations
- **Bulletins PDF** et historique des années précédentes
- Devoirs de la semaine, exercices, corrigés
- Emploi du temps (jour et semaine)
- Absences, avec **justification en ligne** et photo du certificat
- Frais, échéancier, **reçus PDF**
- **Paiement en ligne** : Orange Money, Moov Money, Wave, Sama Money, carte
- Messagerie avec les enseignants
- Alertes push, SMS, e-mail, **WhatsApp, Telegram, Signal**
- Progression de l’enfant dans l’espace élève

</td><td>

- Tableau de bord : progression, série de jours, à faire
- **Cours en ligne** : leçons, vidéos, documents
- **Exercices auto-corrigés** avec chronomètre
- Corrigé détaillé et explications
- **Auto-évaluation** par compétence
- Notes, emploi du temps, devoirs
- Classement de la classe (facultatif)

</td><td>

- Évaluations avec barème et pondération
- Saisie rapide des notes ou **import CSV**
- Brouillon puis publication, avec notification des familles
- Toute modification après publication est **tracée**
- Appel par séance (présent, absent, retard)
- Devoirs et ressources avec pièces jointes
- **Cours en ligne** et éditeur d’exercices (5 types de questions)
- Résultats par élève et par question, report dans le carnet de notes
- Synthèse des auto-évaluations de la classe
- Annonces de classe, messagerie

</td><td>

- Tableau de bord et indicateurs
- Élèves, **import CSV** avec rattachement automatique des fratries
- Classes, matières, coefficients, emploi du temps
- Résultats, rangs, bulletins, passage de classe
- Validation des justificatifs
- Frais, encaissements, recouvrement
- **Passerelles de paiement** et transactions en ligne
- **Bulletins bilingues** français / arabe
- **Canaux de communication** et acheminement
- Comptes élèves, réglages de l’espace élève
- Annonces ciblées (école, niveau, classe)
- Journal d’audit **vérifiable**
- Instances locales et conflits de synchronisation

</td></tr>
</table>

**Types d’établissements pris en charge** : préscolaire · fondamental (1er et 2nd cycles) · lycée · franco-arabe et médersa · centre de formation professionnelle · supérieur et institut · complexe scolaire.

## 💳 Paiement mobile money en ligne

Les familles règlent les frais depuis le portail ou l’application : elles choisissent le frais (ou le reste à payer), le moyen
de paiement, puis confirment sur la page sécurisée de l’opérateur. **Le reçu officiel est émis automatiquement** et un SMS de
confirmation part aussitôt.

| Connecteur | Type | Moyens couverts au Mali |
|---|---|---|
| **Orange Money Web Payment** | Opérateur (API Orange Developer) | Orange Money |
| **Wave Checkout API** | Opérateur | Wave (application ou QR code) |
| **CinetPay** | Agrégateur | Orange Money, Moov Money, Wave, cartes |
| **PayDunya** | Agrégateur | Orange Money, Moov Money, Wave, cartes |
| **Flutterwave** | Agrégateur | Mobile money francophone, cartes (diaspora) |
| **Passerelle HTTP générique** | Sur mesure, sans développement | Moov Money (API marchand), Sama Money, banques, agrégateurs locaux |
| **Simulateur** | Démonstration et formation | Tous, sans argent réel |

- **Interface de paramétrage avancée** : identifiants marchands chiffrés (AES-256-GCM, jamais réaffichés), bac à sable ou
  production, moyens proposés, frais absorbés ou répercutés (% + fixe), montants minimum et maximum, paiement partiel,
  validité d’une demande, ordre d’affichage, **test de connexion**, URL de notification à secret régénérable, aperçu côté familles.
- **Sécurité** : une notification d’opérateur ne fait **jamais** foi. Elle est journalisée (signature HMAC vérifiée pour Wave,
  CinetPay, Flutterwave, PayDunya, passerelle générique), puis déclenche une **vérification serveur à serveur** du statut et du
  montant. Finalisation idempotente sous verrou : jamais deux reçus pour un paiement. Rapprochement automatique toutes les
  2 minutes des notifications perdues.
- **Suivi** : encaissements, taux de réussite, répartition par moyen, journal de chaque transaction, vérification manuelle.

| **Moyens de paiement de l’établissement** | **Catalogue des connecteurs** |
|---|---|
| ![Paiement en ligne](docs/captures/27-paiement-en-ligne.png) | ![Connecteurs](docs/captures/28-connecteurs-paiement.png) |
| **Paramétrage de Wave** | **Transactions en ligne** |
| ![Paramétrage Wave](docs/captures/29-parametrage-wave.png) | ![Transactions](docs/captures/30-transactions-en-ligne.png) |

<table><tr>
<td><img src="docs/captures/m11-frais-payer-en-ligne.png" alt="Frais : payer en ligne" width="100%"><br><sub><b>Frais : payer en ligne</b></sub></td>
<td><img src="docs/captures/m12-choix-moyen-de-paiement.png" alt="Choix du moyen" width="100%"><br><sub><b>Choix du frais et du moyen</b></sub></td>
<td><img src="docs/captures/m13-page-operateur.png" alt="Page de l'opérateur" width="100%"><br><sub><b>Page de l’opérateur</b></sub></td>
<td><img src="docs/captures/m14-paiement-confirme.png" alt="Paiement confirmé" width="100%"><br><sub><b>Reçu émis automatiquement</b></sub></td>
</tr></table>

## 📄 Bulletins bilingues français / arabe

Pour les écoles franco-arabes et les médersas, le bulletin PDF existe en **trois versions** : français, **bilingue** (les deux
écritures face à face) ou **entièrement en arabe** avec une mise en page de droite à gauche. Police Noto Naskh Arabic embarquée,
ligatures et formes contextuelles correctes, noms arabes des matières, nom arabe de l’établissement, période (« الثلاثي الأول »),
mention automatique (« ممتاز », « جيد جدا »…), appréciations saisies en arabe ou en français détectées automatiquement.
La langue par défaut se règle dans **Paramètres** ; elle peut être choisie à chaque édition.

| **Bulletin bilingue** | **Bulletin en arabe (de droite à gauche)** |
|---|---|
| ![Bulletin bilingue](docs/captures/45-bulletin-bilingue.png) | ![Bulletin arabe](docs/captures/46-bulletin-arabe.png) |

## 📡 Canaux de communication : SMS, WhatsApp, Telegram, Signal

| Canal | Fonctionne sans Internet | Principe |
|---|---|---|
| **Fournisseur SMS** | | Passerelle HTTP du fournisseur (modèle de requête paramétrable), noms d’expéditeur déclarés |
| **Modem GSM local** | ✅ | Clé 3G/4G ou modem (Huawei, ZTE, SIMCom, Quectel) avec une puce Orange ou Moov, piloté en commandes AT, alphabet GSM ou UCS-2 automatique |
| **Téléphone Android** | ✅ | Smartphone de l’école avec l’application libre « SMS Gateway », joint sur le Wi-Fi de l’établissement |
| **WhatsApp Business** | | API WhatsApp Cloud, modèles de messages approuvés, consentement du parent |
| **Telegram** | | Bot de l’établissement ou de la plateforme ; le parent relie son compte en un clic (code à usage unique) |
| **Signal** | | Passerelle signal-cli-rest-api auto-hébergée |

- **Acheminement par type de message** (absences, notes, devoirs, annonces, paiements…) : canaux cochés, envoi sur tous
  ou **en cascade jusqu’au premier qui aboutit**, voies SMS par ordre de préférence avec repli automatique.
- **Heures de silence** (heure de Bamako), types **urgents**, plafond de SMS par parent et par jour, préférences de chaque parent.
- **Coupure d’Internet** : l’instance locale détecte la perte de liaison et prévient elle-même les familles des urgences par le
  modem ou le téléphone Android. Les messages sont marqués « relayés » : au retour de la connexion, le central ne les renvoie pas.
- Test de chaque canal avec envoi réel, journal d’envoi par canal et par instance, détection automatique du modem à l’installation
  (`install.sh edge … --modem /dev/ttyUSB0`).

| **Canaux de l’établissement** | **Acheminement par type de message** |
|---|---|
| ![Canaux](docs/captures/31-canaux-communication.png) | ![Acheminement](docs/captures/32-acheminement-messages.png) |
| **Journal d’envoi (central et instance locale)** | **Le parent choisit ses messageries** |
| ![Journal d'envoi](docs/captures/33-journal-envois.png) | <img src="docs/captures/m15-messageries.png" alt="Messageries du parent" width="60%"> |

## 🎒 Espace élève / étudiant / apprenant

Un espace personnel pour chaque élève, accessible sur le portail (ordinateur ou téléphone) avec l’identifiant remis par l’établissement.

- **Cours en ligne** : chapitres et leçons (texte mis en forme, vidéo, documents joints), progression suivie leçon par leçon.
- **Exercices corrigés automatiquement** : choix unique, choix multiples (crédit partiel), vrai/faux, réponse numérique avec
  tolérance, réponse courte (majuscules et accents ignorés). Chronomètre, tentatives limitées, questions mélangées,
  sauvegarde automatique (connexion instable), corrigé détaillé immédiat, après la dernière tentative ou à la fermeture.
- **Auto-évaluation** : l’élève se situe sur 4 niveaux par compétence ; il voit en regard sa réussite mesurée aux exercices.
  L’enseignant voit la synthèse de la classe et repère les notions à retravailler.
- **Côté enseignant** : éditeur de cours et d’exercices, résultats par élève et **par question**, export CSV, **report dans le
  carnet de notes** (sur 20, en brouillon).
- **Hyper paramétrable** : appellation (élève, étudiant, apprenant), rubriques ouvertes, niveaux concernés, format des
  identifiants, réglages par défaut des exercices, échelle d’auto-évaluation, plage horaire d’accès, partage avec les parents,
  classement de la classe (désactivé par défaut), message d’accueil.
- **Cloisonnement strict** : un compte élève n’atteint que son propre espace ; l’API du personnel et des parents lui est fermée.
  Comptes créés par classe en un clic, cartes d’accès imprimables, mot de passe à changer à la première connexion.

| **Accueil de l’élève** | **Leçon** |
|---|---|
| ![Accueil élève](docs/captures/42-espace-eleve-accueil.png) | ![Leçon](docs/captures/44-lecon.png) |
| **Mes cours (élève)** | **Cours en ligne (console)** |
| ![Mes cours](docs/captures/43-espace-eleve-cours.png) | ![Cours en ligne](docs/captures/34-espace-eleve-cours.png) |
| **Éditeur de cours et de leçons** | **Exercices de l’établissement** |
| ![Éditeur de cours](docs/captures/35-editeur-de-cours.png) | ![Exercices](docs/captures/36-exercices.png) |
| **Éditeur d’exercice (enseignant)** | **Résultats par élève et par question** |
| ![Éditeur d'exercice](docs/captures/37-editeur-exercice.png) | ![Résultats](docs/captures/38-resultats-exercice.png) |
| **Comptes élèves** | **Réglages de l’espace élève** |
| ![Comptes élèves](docs/captures/39-comptes-eleves.png) | ![Réglages](docs/captures/40-reglages-espace-eleve.png) |

<table><tr>
<td><img src="docs/captures/e1-accueil-eleve.png" alt="Accueil" width="100%"><br><sub><b>Accueil</b></sub></td>
<td><img src="docs/captures/e2-exercices.png" alt="Exercices" width="100%"><br><sub><b>Exercices à faire</b></sub></td>
<td><img src="docs/captures/e3-consignes-exercice.png" alt="Consignes" width="100%"><br><sub><b>Consignes et tentatives</b></sub></td>
</tr><tr>
<td><img src="docs/captures/e4-question-chronometree.png" alt="Question chronométrée" width="100%"><br><sub><b>Exercice chronométré</b></sub></td>
<td><img src="docs/captures/e5-resultat-corrige.png" alt="Résultat corrigé" width="100%"><br><sub><b>Corrigé détaillé</b></sub></td>
<td><img src="docs/captures/e6-auto-evaluation.png" alt="Auto-évaluation" width="100%"><br><sub><b>Auto-évaluation</b></sub></td>
</tr></table>

## 🎨 Marque blanche

![Une plateforme, trois marques](docs/captures/23-multi-marques.png)

Un **studio de personnalisation** avec aperçu en direct permet à la plateforme (revendeur, réseau d’écoles, ministère) puis à chaque établissement
d’appliquer sa marque partout : console, espace parents, application mobile et installable, bulletins et reçus PDF, SMS et e-mails.

- **Héritage à trois niveaux** (Kalanjɛ → plateforme → établissement), champ par champ, et **droits** fixés par la plateforme
- **8 préréglages** inspirés du Mali, palette de 11 nuances calculée automatiquement, **contrôle des contrastes WCAG** en direct
- **7 polices embarquées** (aucun CDN : fonctionne sur l’instance locale sans Internet), arrondis, densité, ombres
- Page de connexion en **3 mises en page**, logo, image de fond, accroche
- Bulletins et reçus : en-tête, **signature, cachet**, signataire, filigrane, pied de page
- **Domaine personnalisé** vérifié par DNS, certificat HTTPS automatique
- **Historique des versions** et restauration, export et import JSON, CSS personnalisé assaini

| Studio : couleurs et préréglages | Studio : bulletins avec cachet et filigrane |
|:---:|:---:|
| ![Couleurs](docs/captures/18-personnalisation-couleurs.png) | ![Documents](docs/captures/19-personnalisation-documents.png) |
| **Page de connexion** | **Domaine personnalisé** |
| ![Connexion](docs/captures/20-personnalisation-connexion.png) | ![Domaine](docs/captures/21-personnalisation-domaine.png) |

| Un enfant, l’autre école, l’autre marque | Connexion à la marque de l’école | Droits fixés par la plateforme |
|:---:|:---:|:---:|
| <img src="docs/captures/m9-autre-ecole-autre-marque.png" width="230"> | <img src="docs/captures/m10-connexion-marque-ecole.png" width="230"> | <img src="docs/captures/22-droits-plateforme.png" width="420"> |

| Nom d’expéditeur SMS en attente : SMS signés de l’école | Registre des expéditeurs (super-administrateur) |
|:---:|:---:|
| ![Expéditeur SMS](docs/captures/24-expediteur-sms-en-attente.png) | ![Expéditeurs SMS](docs/captures/25-expediteurs-sms.png) |

Guide complet : [docs/MARQUE_BLANCHE.md](docs/MARQUE_BLANCHE.md) · Identité par défaut : [docs/CHARTE_GRAPHIQUE.md](docs/CHARTE_GRAPHIQUE.md)

## 📸 Captures d’écran

### Console d’administration

| Tableau de bord | Résultats et bulletins |
|:---:|:---:|
| ![Tableau de bord](docs/captures/02-tableau-de-bord.png) | ![Résultats](docs/captures/05-resultats.png) |
| **Saisie des notes par l’enseignant** | **Appel en classe** |
| ![Saisie des notes](docs/captures/11-saisie-des-notes.png) | ![Appel](docs/captures/12-appel.png) |
| **Fiche élève, parents et bulletins** | **Emploi du temps** |
| ![Fiche élève](docs/captures/04-fiche-eleve.png) | ![Emploi du temps](docs/captures/06-emploi-du-temps.png) |
| **Frais de scolarité et recouvrement** | **Liste des élèves** |
| ![Frais](docs/captures/07-frais.png) | ![Élèves](docs/captures/03-eleves.png) |

### Multi-établissements

| Établissements de la plateforme | Création d’une médersa en une opération |
|:---:|:---:|
| ![Établissements](docs/captures/13-etablissements.png) | ![Nouvel établissement](docs/captures/14-nouvel-etablissement.png) |
| **Médersa : matières bilingues français/arabe** | **Portail parents sur ordinateur** |
| ![Matières bilingues](docs/captures/15-medersa-matieres-bilingues.png) | ![Portail parents](docs/captures/17-portail-parents.png) |

### Mode hybride et sécurité

| Instance locale de l’établissement | Serveur central et instances enrôlées |
|:---:|:---:|
| ![Instance locale](docs/captures/16-instance-locale.png) | ![Synchronisation](docs/captures/09-synchronisation-central.png) |
| **Double authentification** | **Vérification d’intégrité du journal d’audit** |
| ![Double authentification](docs/captures/10-double-authentification.png) | ![Audit](docs/captures/08-audit-integrite.png) |

### Portail des parents sur téléphone

| Accueil familial | Résultats | Devoirs | Absences |
|:---:|:---:|:---:|:---:|
| <img src="docs/captures/m2-accueil.png" width="200"> | <img src="docs/captures/m3-notes.png" width="200"> | <img src="docs/captures/m4-devoirs.png" width="200"> | <img src="docs/captures/m5-absences.png" width="200"> |
| **Frais et reçus** | **Emploi du temps** | **Messagerie** | **Connexion** |
| <img src="docs/captures/m6-frais.png" width="200"> | <img src="docs/captures/m7-emploi-du-temps.png" width="200"> | <img src="docs/captures/m8-messages.png" width="200"> | <img src="docs/captures/m1-connexion.png" width="200"> |

> L’application mobile (Expo) reprend les mêmes écrans, avec les notifications push et un cache hors connexion.

## 🏗️ Architecture

```mermaid
flowchart LR
  subgraph Familles
    P[📱 Application mobile]
    W[🌐 Portail parents]
  end
  subgraph VPS["☁️ Serveur central (VPS)"]
    C[Caddy · HTTPS<br/>*.kalanje.com]
    A[API Node.js<br/>rôle restreint]
    D[(PostgreSQL 16<br/>Row-Level Security)]
    N[Dispatcher<br/>push · SMS · e-mail]
  end
  subgraph Ecole["🏫 Établissement (mini-PC, sans Internet)"]
    EC[Console + portail<br/>réseau local]
    EA[API locale]
    ED[(PostgreSQL local)]
  end
  P & W --> C --> A --> D
  N --> D
  EC --> EA --> ED
  EA <-. "synchronisation<br/>dès que la connexion revient" .-> A
```

- **Synchronisation** :
  - des triggers PostgreSQL capturent chaque écriture ;
  - les changements partent dans les deux sens ;
  - la dernière écriture l’emporte, ligne par ligne ;
  - les conflits sont arbitrés dans la console ;
  - chaque changement est contrôlé pour rester dans le périmètre de l’établissement.
- **Cloisonnement** : chaque requête s’exécute dans une transaction qui porte le contexte de l’utilisateur. PostgreSQL filtre alors chaque ligne (`FORCE ROW LEVEL SECURITY` sur 25 tables).

Détails : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

| Dossier | Contenu | Technologies |
|---|---|---|
| `apps/backend` | API, sécurité, synchronisation, PDF, notifications | Node.js 22 · Express 5 · TypeScript · Drizzle · PostgreSQL 16 · Zod |
| `apps/admin` | Console d’administration | React 19 · Vite · TanStack Query · Tailwind CSS 4 |
| `apps/web` | Portail parents, installable (PWA) | React 19 · Vite |
| `apps/mobile` | Application Android et iOS | Expo SDK 58 · React Native · Expo Router |
| `infra/`, `ops/` | HTTPS, rôles de base de données, sauvegardes, durcissement | Caddy · Docker · Bash |

## 🔐 Sécurité

| Couche | Mesures |
|---|---|
| Identité | bcrypt (coût 12), politique de mots de passe, **double authentification TOTP** obligatoire pour les administrateurs, blocage après 5 échecs |
| Sessions | JWT de 15 min, rafraîchissement à usage unique, **détection de vol de jeton**, révocation instantanée |
| Données | **Row-Level Security** par établissement, rôle applicatif sans privilège, secrets chiffrés AES-256-GCM |
| Cloisonnement | Chaque changement reçu d’une instance locale est vérifié (ligne, propriétaire, **clés étrangères**) ; un parent suivi par plusieurs écoles ne peut être rattaché qu’avec **son code d’accord** et ne peut pas être modifié par une autre école |
| Marque blanche | Images vérifiées par signature binaire (SVG refusé), CSS assaini, domaines vérifiés par DNS avant tout certificat, droits appliqués par le serveur |
| Traçabilité | Journal d’audit **chaîné SHA-256** et immuable, vérifiable depuis la console |
| Fichiers | Contrôle de la **signature binaire**, noms aléatoires, téléchargement isolé (`sandbox`) |
| Transport | HTTPS automatique, HSTS, CSP stricte, en-têtes durcis, CORS en liste blanche |
| Infrastructure | Conteneurs non-root en lecture seule, base sur réseau interne, sauvegardes chiffrées, script de durcissement du VPS |
| Chaîne logicielle | CI sur base PostgreSQL réelle, test réel du serveur web (certificats à la demande), **installation complète de bout en bout**, ShellCheck, CodeQL, `npm audit`, Gitleaks, Dependabot, images signées (SBOM, provenance) |

Détails : [docs/SECURITE.md](docs/SECURITE.md) · Signaler une faille : [SECURITY.md](SECURITY.md)

## 🚀 Démarrage rapide

Prérequis : **Node.js 22+** et **PostgreSQL 16**.

```bash
# 1. Base : un rôle propriétaire et un rôle applicatif restreint (soumis à la RLS)
psql -U postgres -c "CREATE ROLE kalanje LOGIN SUPERUSER PASSWORD 'kalanje';" \
                 -c "CREATE ROLE kalanje_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD 'app_dev_password';" \
                 -c "CREATE DATABASE kalanje OWNER kalanje;"

# 2. Dépendances, schéma et données de démonstration
npm run install:all
cp apps/backend/.env.example apps/backend/.env   # adapter les deux URL de connexion
npm run db:migrate && npm run db:seed

# 3. Lancement (trois terminaux)
npm run dev:api      # API              → http://localhost:4000/api
npm run dev:admin    # console          → http://localhost:5174
npm run dev:web      # portail parents  → http://localhost:5173
```

### Comptes de démonstration

| Profil | Identifiant | Mot de passe |
|---|---|---|
| Super-administrateur | `admin@kalanje.com` | `Admin@2026` |
| Direction — Lycée L’Excellence | `direction@lycee-excellence.ml` | `Direction@2026` |
| Direction — École Les Étoiles (marque « Étoiles Connect ») | `direction@cs-etoiles.ml` | `Direction@2026` |
| Direction — Médersa Nour Al-Ilm (marque « Nour Connect ») | `direction@medersa-nour.ml` | `Direction@2026` |
| Direction — CFP Sabati | `direction@cfp-sabati.ml` | `Direction@2026` |
| Enseignant de mathématiques | `+22370000001` | `Prof@2026` |
| **Parent de 3 enfants dans 2 écoles** | `+22376123456` | `Parent@2026` |
| **Élève (espace élève, 10e Sciences)** | `moussa.traore` | `Eleve@2026` |

Le Lycée L’Excellence dispose d’un **simulateur de paiement** (parcours complet sans argent réel) et la Médersa Nour Al-Ilm
édite ses bulletins en **bilingue français / arabe**.

### Tests

```bash
createdb -U kalanje kalanje_test && createdb -U kalanje kalanje_edge_test
npm test   # 115 tests : parcours métier, RLS, MFA, jetons, fichiers, audit, synchronisation sur deux bases, marque blanche,
           # paiement en ligne (webhooks signés, falsification, idempotence), bulletins bilingues, modem GSM simulé (AT),
           # Telegram, WhatsApp, cascade, heures de silence, relais hors connexion, espace élève et son cloisonnement
```

## 🌍 Mise en production

**Une commande, de la machine vierge à la plateforme en ligne** : contrôles (système, DNS, ports), Docker, durcissement, dépôt git,
secrets, images, base de données, super-administrateur, HTTPS, sauvegardes chiffrées quotidiennes, surveillance avec redémarrage
automatique, mises à jour automatiques facultatives et tests de fumée. Le relancer met à jour sans toucher aux secrets ni aux données.

```bash
# Serveur central : une commande (le dépôt est cloné dans /opt/kalanje)…
curl -fsSL https://raw.githubusercontent.com/optimiumnexusllc/Kalanje/main/install.sh | sudo bash -s -- \
  central --domain kalanje.com --email ops@kalanje.com --admin admin@kalanje.com

# … ou depuis un clone git (ou sans argument : assistant interactif)
sudo git clone https://github.com/optimiumnexusllc/Kalanje.git /opt/kalanje
cd /opt/kalanje && sudo ./install.sh central --domain kalanje.com --email ops@kalanje.com --admin admin@kalanje.com

# Instance locale d'un établissement : commande prête à copier dans la console (Synchronisation › Enrôler)
curl -fsSL …/install.sh | sudo bash -s -- edge --central https://api.kalanje.com --code KJ-XXXX-XXXX-XXXX-XXXX

# Mises à jour et exploitation
sudo kalanjectl update --check     # nouvelle version publiée ?
sudo kalanjectl update             # sauvegarde → mise à jour → tests, retour arrière automatique si échec
sudo kalanjectl rollback           # revenir à la version précédente
sudo kalanjectl status | doctor | backup | restore | history | logs
```

Runbook complet, avec toutes les commandes : [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md).

<img src="docs/captures/26-enrolement-instance-locale.png" alt="Enrôlement d'une instance locale : commande prête à copier" width="100%">


| Cible | Commande | Guide |
|---|---|---|
| Serveur central (VPS) | `install.sh central …` | [Déploiement, partie 3](docs/DEPLOIEMENT.md#3-installer-le-serveur-central) |
| Instance locale (établissement) | `install.sh edge --code KJ-…` | [Déploiement, partie 6](docs/DEPLOIEMENT.md#6-instance-locale-dun-établissement) |
| Mise à jour, retour arrière, diagnostic | `kalanjectl update · rollback · doctor` | [Déploiement, partie 7](docs/DEPLOIEMENT.md#7-mises-à-jour) |
| Publication d’une version | `git tag v1.2.0 && git push --tags` | [Déploiement, partie 13](docs/DEPLOIEMENT.md#13-publier-une-version) |
| Application mobile | `npx eas-cli build -p android` | [Déploiement, partie 14](docs/DEPLOIEMENT.md#14-application-mobile) |
| Super-administrateur supplémentaire | `kalanjectl create-admin <email>` | |

## 📚 Documentation

- [Cahier des charges](docs/CAHIER_DES_CHARGES.md) : vision, fonctionnalités, exigences, planning
- [Architecture](docs/ARCHITECTURE.md) : multi-établissements, synchronisation, composants
- [Sécurité](docs/SECURITE.md) : mesures détaillées et recommandations d’exploitation
- [Déploiement](docs/DEPLOIEMENT.md) : VPS, instance locale, application mobile, GitHub
- [Marque blanche](docs/MARQUE_BLANCHE.md) : niveaux, studio, domaines personnalisés, sécurité, API
- [Charte graphique](docs/CHARTE_GRAPHIQUE.md) : nom, logo, couleurs, typographie, motif, composants
- [Paiement en ligne](docs/PAIEMENT_EN_LIGNE.md) : connecteurs, paramétrage, sécurité, rapprochement
- [Canaux de communication](docs/CANAUX_COMMUNICATION.md) : modem GSM, Android, WhatsApp, Telegram, Signal, relais hors connexion
- [Espace élève](docs/ESPACE_ELEVE.md) : comptes, cours, exercices, auto-évaluation, réglages, bulletins bilingues

## 🗺️ Feuille de route

- [x] Paiement mobile money en ligne (Orange Money, Moov Money, Wave, Sama Money, cartes, agrégateurs)
- [x] Bulletins bilingues français/arabe en PDF
- [x] Modem SMS local, WhatsApp, Telegram et Signal pour prévenir les familles, y compris pendant une coupure d’Internet
- [x] Espace élève (cours, exercices, auto-évaluation)
- [ ] Interface en bambara et en arabe
- [ ] Espace élève dans l’application mobile (aujourd’hui : portail web installable)
- [ ] Paiement des frais par prélèvement planifié (échéancier automatique)

## 📄 Licence

Logiciel propriétaire. Tous droits réservés. Voir [LICENSE](LICENSE).
