# Espace élève / étudiant / apprenant

## 1. Activer

Console › Paramètres › Modules : **Espace élève** (actif par défaut). Console › Espace élève › **Réglages** :

| Réglage | Effet |
|---|---|
| Appellation | Espace élève, étudiant ou apprenant (par défaut selon les libellés de l’établissement) |
| Rubriques | Cours, exercices, auto-évaluation, notes, emploi du temps, devoirs, classement (désactivé par défaut) |
| Niveaux ouverts | Aucun coché = tous ; sinon seuls ces niveaux accèdent à l’espace |
| Identifiant | Matricule (`lpe20260042`) ou `prenom.nom.code-école` (`awa.traore.lpe`) — toujours unique sur la plateforme |
| Plage horaire | Accès limité (ex. 06:00–22:00, heure de Bamako) |
| Partage avec les parents | Progression et résultats visibles dans le portail des parents |
| Exercices par défaut | Tentatives, seuil de réussite, visibilité du corrigé, note retenue |
| Échelle d’auto-évaluation | 4 libellés (je découvre · je progresse · je maîtrise · je peux l’expliquer) |

## 2. Comptes

Console › Espace élève › **Comptes** : « Créer les accès manquants » pour toute une classe, cartes imprimables, nouveau mot de
passe, suspension (sessions révoquées). Mot de passe provisoire à changer à la première connexion. Connexion sur le portail des
parents (même adresse) avec l’identifiant élève.

**Cloisonnement** : un compte `STUDENT` n’accède qu’à `/api/student/*` et aux pièces jointes de ses propres cours ;
l’API du personnel et des parents lui répond 403. Chaque requête vérifie le module, le niveau et la plage horaire.

## 3. Contenus (enseignants)

- **Cours** : chapitre → leçons (Markdown : titres, gras, listes, encadrés, liens), vidéo (lien HTTPS), documents joints,
  durée, ordre ; publication avec notification des élèves.
- **Exercices** : entraînement, évalué ou auto-évaluation ; 5 types de questions (choix unique, choix multiples avec crédit
  partiel, vrai/faux, numérique avec tolérance, réponse courte tolérante aux accents) ; compétence visée et explication par
  question ; tentatives, durée, ouverture/fermeture, questions mélangées, corrigé immédiat / après la dernière tentative /
  à la fermeture / jamais, note retenue (meilleure, dernière, moyenne).
- **Résultats** : par élève et par question (taux de réussite), export CSV, **report dans le carnet de notes** (évaluation en
  brouillon sur 20).
- **Auto-évaluations** : niveau moyen par compétence et nombre d’élèves en difficulté.

## 4. Côté élève

Tableau de bord (progression, série de jours d’activité, exercices à faire, devoirs, cours du jour, derniers résultats,
classement facultatif), cours et leçons, exercices avec chronomètre et **sauvegarde automatique**, corrigé détaillé,
auto-évaluation avec réussite mesurée en regard, notes, emploi du temps et devoirs.

## 5. Bulletins bilingues

Paramètres › **Nom de l’établissement en arabe** et **Langue des bulletins** (français, bilingue, arabe). À l’édition, la langue
peut être forcée (`?lang=fr|bilingue|ar`). Écoles franco-arabes : bilingue par défaut dès que l’arabe est activé.

## 6. Synchronisation et tests

Cours, leçons, exercices, questions, tentatives, progression et auto-évaluations sont synchronisés avec les instances locales
(contrôle des clés étrangères par établissement). Tests : `tests/student.test.ts` et `tests/bulletins.test.ts`.
