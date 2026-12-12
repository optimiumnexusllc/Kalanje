# Kalanje — Cahier des charges v3.0

**Kalanjɛ** (Kalanje) — *« l'union pour l'étude »* (bambara : *kalan*, l'étude, l'école ; *jɛ*, l'union, se réunir).
Plateforme de gestion et de suivi scolaire hybride et multi-établissements, conçue pour le Mali : écoles fondamentales, lycées, écoles franco-arabes et médersas, centres de formation professionnelle, instituts.

> Slogan : *« L'école, les parents et les élèves, ensemble. »* La plateforme fait se rejoindre les trois acteurs de la réussite scolaire.

| Version | Date       | Objet                                                                 |
|---------|------------|-----------------------------------------------------------------------|
| 1.0     | —          | Version initiale (Tiero Vision SARL)                                  |
| 2.0     | 10/12/2026 | Refonte complète : incohérences levées, modules ajoutés, exigences chiffrées |
| 3.0     | 12/12/2026 | Nom Kalanje, mode hybride hors connexion, types d'établissements maliens, sécurité de niveau entreprise |

---

## 1. Vision

Une plateforme unique qui relie l'**école**, les **enseignants** et les **familles** :

- le parent suit **tous ses enfants** (même classe, classes différentes, établissements différents) depuis **un seul compte**, sur Android ou sur le web ;
- l'enseignant publie notes, devoirs, exercices et corrigés, et fait l'appel ;
- l'administration pilote l'établissement : élèves, classes, comptes, bulletins, frais de scolarité, communication.

La plateforme est **multi-établissements (multi-tenant)** dès la v1 : chaque école est isolée, mais un même parent peut être rattaché à des élèves de plusieurs écoles partenaires.

## 1 bis. Mode hybride : fonctionner sans Internet

Les coupures d'Internet et d'électricité sont fréquentes ; la plateforme ne doit jamais bloquer l'école.

- **Instance locale** (mini-PC dans l'établissement, sur onduleur) : console et portail servis sur le réseau de l'école, **100 % fonctionnels sans Internet** (appel, notes, paiements, bulletins).
- **Serveur central** (VPS) : accès des parents depuis leur téléphone, direction à distance, envoi des SMS et notifications, sauvegarde globale.
- **Synchronisation automatique et bidirectionnelle** dès que la connexion revient, sans action de l'utilisateur ; conflits signalés et arbitrés dans la console.
- Un établissement sans instance locale travaille directement en ligne. Les deux modes coexistent.

## 1 ter. Types d'établissements (un environnement complet par établissement)

| Type | Barème | Périodes | Désignations | Particularités |
|---|---|---|---|---|
| Préscolaire | /10 | trimestres | Section | rang masqué |
| École fondamentale (1er et 2nd cycles) | /10 | trimestres | Élève, classe | 1re à 9e année (DEF) |
| Lycée | /20 | trimestres | Élève, classe | 10e, 11e, Terminale (BAC) |
| Franco-arabe / médersa | /20 | trimestres | Élève, classe | matières bilingues français/arabe (Coran, Fiqh, Hadith…) |
| Centre de formation professionnelle | /20 | semestres | Apprenant, promotion, formateur | CAP, BT, formations qualifiantes |
| Supérieur / institut | /20 | semestres | Étudiant, promotion | unités d'enseignement |
| Complexe scolaire | /20 | trimestres | Élève, classe | plusieurs cycles |

Chaque établissement dispose de **toutes les fonctionnalités**, de son adresse propre (`nom-ecole.kalanje.com`), de sa couleur, de ses langues et de ses modules activables. Ses données sont cloisonnées au niveau de la base de données.

## 1 quater. Marque blanche

La plateforme peut être distribuée sous la marque d'un établissement, d'un réseau d'écoles, d'un revendeur ou d'une institution :
nom, couleurs, polices, logos, page de connexion, bulletins et reçus (signature, cachet, filigrane), SMS, e-mails, application installable
et domaine personnalisé. Trois niveaux héritables (Kalanjɛ, plateforme, établissement), droits fixés par la plateforme, aperçu en direct,
contrôle des contrastes, historique des versions. Voir [MARQUE_BLANCHE.md](MARQUE_BLANCHE.md).

## 2. Décisions qui lèvent les ambiguïtés de la v1

| Sujet v1                         | Décision v2 |
|----------------------------------|-------------|
| Interface enseignant non prévue  | La **console web** sert à la fois l'administration et les enseignants, avec des menus et droits filtrés par rôle. |
| Saisie ou import des notes       | **Les deux** : saisie directe dans la console + **import CSV** (élèves, notes). Une API REST documentée permet l'intégration d'un logiciel existant. |
| Multi-établissement « si possible » | **Exigence v1** : modèle multi-tenant, `schoolId` sur toutes les données. |
| Circuit des notes                | Note saisie en **brouillon** → **publiée** par l'enseignant (ou l'admin). Toute modification d'une note publiée est **journalisée** (ancienne/nouvelle valeur, auteur, date). |
| Notifications                    | Canaux : **in-app**, **push** (Android), **SMS** (passerelle configurable), **e-mail**. Le parent choisit ses canaux. |
| iOS                              | Couvert par le **portail web responsive** (installable en PWA) ; l'app Expo compile aussi pour iOS si besoin. |

## 3. Profils et droits

| Rôle            | Périmètre | Droits principaux |
|-----------------|-----------|-------------------|
| Super-admin     | Plateforme | Création des établissements, supervision globale, statistiques. |
| Admin école     | Son établissement | Années scolaires, périodes, classes, matières, enseignants, élèves, parents, rattachements, annonces, frais, bulletins, imports, journal d'audit. |
| Enseignant      | Ses classes × matières | Évaluations et notes, devoirs, exercices/corrigés, appel (absences/retards), messages avec les parents de ses élèves. |
| Parent / tuteur | Ses enfants rattachés uniquement | Consultation, téléchargement, justification d'absences, messagerie, suivi des paiements, préférences de notification. |

Contrôle d'accès vérifié **côté serveur** à chaque requête (un parent ne peut jamais lire un élève non rattaché, un enseignant ne peut agir que sur ses classes).

## 4. Fonctionnalités

### 4.1 Comptes et authentification
- Connexion par **téléphone ou e-mail** + mot de passe (beaucoup de parents n'ont pas d'e-mail).
- Mot de passe provisoire généré par l'administration, **changement obligatoire** à la première connexion.
- Réinitialisation par **code OTP SMS/e-mail** ou par l'administration.
- Jetons JWT courte durée + jeton de rafraîchissement ; blocage temporaire après 5 échecs.

### 4.2 Multi-enfants (cœur du produit)
- Un parent ↔ N élèves ; un élève ↔ N tuteurs (père, mère, tuteur légal), avec **lien de parenté** et **tuteur principal**.
- Sélecteur « Mes enfants » permanent (nom, photo, classe, établissement).
- **Vue famille consolidée** : moyenne, devoirs à venir, absences, impayés, alertes pour chaque enfant.
- Chaque notification indique l'enfant concerné.
- Désactivation d'un rattachement par l'administration (séparation, décision de justice) sans supprimer l'historique.

### 4.3 Structure pédagogique
- Années scolaires, **périodes** (trimestres ou semestres, configurables).
- Niveaux, classes, matières avec **coefficients par classe**.
- Affectations enseignant × classe × matière ; professeur principal.

### 4.4 Évaluations, notes et bulletins
- Évaluations typées (devoir, interrogation, composition) avec **barème** (/20 par défaut) et **poids**.
- Moyenne par matière = moyenne pondérée des évaluations ramenée sur 20 ; moyenne générale = moyenne pondérée par les coefficients.
- **Rang** dans la classe (activable par l'établissement), moyennes min/max/classe.
- Appréciations par matière et appréciation générale.
- **Bulletin PDF** généré à la demande, téléchargeable par le parent.
- Historique sur toutes les périodes et années.

### 4.5 Devoirs, exercices, corrigés
- Devoirs par classe et matière, date limite, pièces jointes.
- Exercices et corrigés ; corrigé publiable à une date choisie.
- Vue **« semaine »** : devoirs des 7 prochains jours classés par jour et matière.

### 4.6 Emploi du temps
- Créneaux hebdomadaires par classe (jour, heure, matière, enseignant, salle).
- Vue jour et semaine, export PDF.

### 4.7 Vie scolaire — absences et retards *(nouveau)*
- Appel par l'enseignant ou saisie par l'administration.
- Notification immédiate du parent.
- **Justification en ligne** par le parent (motif + pièce jointe), validée par l'administration.
- Statistiques d'assiduité par élève et par classe.

### 4.8 Communication
- **Annonces** ciblées : tout l'établissement, un niveau, une classe ; option « épinglée » ; accusé de lecture.
- **Messagerie** parent ↔ enseignant / administration *(nouveau)*, fil par élève.
- Centre de notifications avec historique.

### 4.9 Frais de scolarité *(nouveau)*
- Grille de frais par classe (inscription, scolarité par tranches, cantine, transport…).
- Enregistrement des paiements (espèces, mobile money, virement) avec **reçu PDF**.
- Le parent voit le **solde dû** par enfant et les échéances ; relances automatiques.
- Point d'intégration prévu pour le paiement mobile money en ligne (Orange Money, Moov Money…).

### 4.10 Administration
- Import CSV des élèves et des notes, avec rapport d'erreurs.
- Passage de classe et archivage en fin d'année.
- Tableau de bord : effectifs, comptes activés, taux d'absentéisme, recouvrement des frais.
- **Journal d'audit** consultable : connexions, modifications de notes, rattachements, paiements.

## 5. Exigences non fonctionnelles (mesurables)

| Critère        | Exigence |
|----------------|----------|
| Disponibilité  | ≥ 99,5 % mensuel hors maintenance annoncée 48 h à l'avance. |
| Performance    | API : 95 % des requêtes < 500 ms ; écran parent utilisable en < 3 s sur réseau 3G. |
| Faible connexion | App mobile : **cache hors ligne** des dernières données (notes, devoirs, emploi du temps), APK < 30 Mo, réponses API compressées (gzip). |
| Volumétrie     | Dimensionnée pour 50 établissements, 50 000 élèves, 80 000 parents, 2 000 utilisateurs simultanés. |
| Sécurité       | Défense en profondeur : Row-Level Security PostgreSQL, rôle applicatif sans privilège, double authentification obligatoire pour les administrateurs, révocation instantanée, détection de vol de jeton, audit chaîné SHA-256 immuable, contrôle binaire des fichiers, secrets chiffrés au repos, HTTPS/HSTS/CSP, conteneurs durcis, sauvegardes chiffrées. Détail : `docs/SECURITE.md`. |
| Continuité     | Instance locale opérationnelle sans Internet ; resynchronisation automatique ; aucune perte de saisie lors d'une coupure. |
| Sauvegarde     | Sauvegarde PostgreSQL quotidienne, conservée 30 jours, restauration testée chaque trimestre (RPO 24 h, RTO 4 h). |
| Ergonomie      | Parcours parent en 2 gestes maximum vers une information ; icônes explicites ; interface pensée pour des utilisateurs peu familiers du numérique. |
| Langues        | Français en v1 ; architecture i18n prête pour le bambara et l'anglais. |
| Évolutivité    | API sans état (scalable horizontalement), conteneurs Docker. |

## 6. Protection des données
- Conformité à la réglementation malienne sur la protection des données personnelles (loi n°2013-015 et autorité de contrôle compétente) ; formalités préalables à accomplir par l'exploitant.
- Données hébergées chez un hébergeur identifié par contrat ; chiffrement en transit.
- Minimisation : seules les données nécessaires au suivi scolaire sont collectées ; photo facultative.
- Durées de conservation : données scolaires conservées pendant la scolarité + 5 ans ; journaux d'audit 1 an.
- Droit d'accès et de rectification des parents via l'administration.

## 7. Architecture technique

Voir `docs/ARCHITECTURE.md` : serveur central (Caddy HTTPS, API Node.js, PostgreSQL avec RLS), instances locales synchronisées, portail parents (PWA), console d'administration, application mobile Expo.

## 8. Livrables
1. Code source complet (backend, portail web, console, application mobile) et droits de propriété transférés au client.
2. Scripts de déploiement Docker et documentation d'installation.
3. Documentation de l'API.
4. Guides utilisateur : parent, enseignant, administration.
5. Formation : administrateurs (1 jour), enseignants (½ journée), séance d'information parents.

## 9. Recette
Chaque fonctionnalité est validée par un scénario de test signé (exemples) :
- Un parent de 3 enfants dans 2 établissements voit les 3 enfants et bascule sans se reconnecter.
- Un parent ne peut pas accéder à un élève non rattaché (réponse 403).
- Une note modifiée après publication apparaît dans le journal d'audit.
- Une absence saisie déclenche une notification au parent en moins d'1 minute.
- Le bulletin PDF reproduit exactement les moyennes affichées à l'écran.

## 10. Planning indicatif

| Lot | Contenu | Durée |
|-----|---------|-------|
| 1 | Cadrage, maquettes, validation | 3 semaines |
| 2 | Backend + console admin (structure, comptes, notes) | 6 semaines |
| 3 | Portail parents + app mobile | 5 semaines |
| 4 | Absences, messagerie, paiements, notifications | 4 semaines |
| 5 | Recette, pilote dans 1–2 écoles, corrections | 4 semaines |
| 6 | Déploiement, formation | 2 semaines |

## 11. Maintenance
- Garantie corrective de 6 mois après la mise en production.
- Contrat de maintenance ensuite : support, mises à jour de sécurité, évolutions.
- Réversibilité : export complet des données (CSV/SQL) sur demande.

## 12. Évolutions envisagées (v2+)
Paiement mobile money en ligne (Orange Money, Moov Money, Wave), modem SMS local pour les instances hors connexion, espace élève, bulletins bilingues français/arabe, cahier de textes numérique, cantine et transport, statistiques avancées, langues locales avec messages vocaux.
