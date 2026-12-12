# Sécurité de Kalanje

Principe : **défense en profondeur**. Chaque couche suppose que la précédente peut céder.

## 1. Identité et sessions

| Mesure | Détail |
|---|---|
| Mots de passe | bcrypt coût 12. Politique : 10 caractères minimum, lettres et chiffres, refus des mots de passe courants. Mot de passe provisoire à changer à la première connexion. |
| Double authentification | TOTP (Google/Microsoft Authenticator, Aegis), fonctionne sans réseau. **Obligatoire** pour les super-admins et chefs d'établissement (`MFA_REQUIRED_ROLES`). Secret chiffré au repos en AES-256-GCM. |
| Jetons | JWT HS256 de 15 min, avec algorithme imposé, émetteur, audience et type vérifiés. Jeton de rafraîchissement opaque, haché en base, **à usage unique (rotation)**. |
| Vol de jeton | La réutilisation d'un jeton de rafraîchissement déjà consommé révoque **toutes** les sessions du compte et lève une alerte `SECURITY_TOKEN_REUSE` dans l'audit. |
| Révocation instantanée | Une « version de jeton » est contrôlée à chaque requête. Désactiver un compte, changer son mot de passe ou son identifiant, ou activer la double authentification coupe immédiatement tous ses accès. |
| Force brute | Limitation par adresse IP et par compte visé. Blocage 15 min après 5 échecs. Temps de réponse identique que le compte existe ou non (pas d'énumération). |
| Réinitialisation | Code OTP à 6 chiffres, haché, 15 min, 5 essais, comparaison à temps constant. |

## 2. Autorisation (trois couches)

1. **Rôles** : super-admin, administration, enseignant, parent.
2. **Contrôles applicatifs** : un parent n'accède qu'à ses enfants, un enseignant qu'à ses classes et matières, un administrateur qu'aux comptes de son établissement.
3. **Row-Level Security PostgreSQL** :
   - l'API se connecte avec `kalanje_app`, un rôle **sans** super-utilisateur, sans `BYPASSRLS` et sans propriété des tables ;
   - même en cas de bogue applicatif, une requête ne peut ni lire ni écrire une ligne d'un autre établissement ;
   - une ligne d'un autre établissement est invisible (404), donc son existence n'est même pas révélée.

Les tâches système (migrations, synchronisation, envoi des notifications) utilisent un rôle propriétaire distinct, jamais exposé aux requêtes des utilisateurs.

## 3. Traçabilité

- Journal d'audit de toutes les actions sensibles : connexions et échecs, modification d'une note publiée (ancienne et nouvelle valeur), paiements, rattachements, double authentification, synchronisation.
- **Chaînage cryptographique SHA-256** : chaque entrée contient l'empreinte de la précédente. Toute modification ou suppression casse la chaîne et est détectée (*Journal d'audit → Vérifier l'intégrité*).
- Le rôle applicatif n'a **aucun droit** `UPDATE` ni `DELETE` sur le journal : il est immuable.
- Journaux d'accès JSON avec identifiant de requête, sans jeton ni données personnelles dans les URL.

## 4. Fichiers

- Types autorisés : PDF, images, Word, Excel, texte, et 10 Mo au maximum.
- **Contrôle de la signature binaire** : un exécutable renommé en `.pdf` est refusé.
- Noms aléatoires (UUID) et extension imposée par le type. Le chemin de stockage est validé, ce qui empêche toute remontée d'arborescence.
- Fichiers servis uniquement après contrôle d'accès, avec `Content-Security-Policy: sandbox` et `nosniff`.

## 5. Transport et en-têtes

- HTTPS obligatoire. Caddy fournit les certificats Let's Encrypt ; les sous-domaines d'établissements reçoivent les leurs à la demande, et uniquement s'ils existent. HSTS avec preload.
- Instance locale : HTTPS par autorité de certification interne.
- En-têtes : CSP stricte (`default-src 'self'`, `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cache-Control: no-store` sur l'API.
- CORS en liste blanche explicite (le joker `*` est refusé en production).

## 6. Synchronisation

- Chaque instance locale possède un jeton unique de 320 bits, affiché une seule fois et stocké haché. Il est révocable immédiatement en cas de vol du matériel.
- Périmètre vérifié côté central pour **chaque** changement reçu :
  - établissement de l'instance uniquement ;
  - pas de compte super-admin, pas de personnel d'une autre école ;
  - pas de changement de rôle, pas d'origine usurpée.

  Les refus sont journalisés.
- Liste blanche des tables, clés validées (UUID) et requêtes paramétrées.

## 7. Infrastructure

- Conteneurs non-root, système de fichiers en lecture seule, `no-new-privileges`, toutes les capacités Linux retirées.
- Base de données sur un réseau Docker **interne** (jamais exposée).
- Script de durcissement du VPS : SSH par clé uniquement, pare-feu UFW, fail2ban, mises à jour de sécurité automatiques, paramètres noyau.
- Sauvegardes quotidiennes **chiffrées** (AES-256, PBKDF2 600 000 itérations), rotation sur 30 jours, copie hors site possible (rclone).
- Démarrage refusé en production si un secret est faible ou absent.

## 8. Chaîne logicielle (GitHub)

- Intégration continue : tests de sécurité, de RLS et de synchronisation sur une vraie base PostgreSQL à chaque commit.
- CodeQL (analyse statique `security-extended`), `npm audit`, Gitleaks (secrets commités), Dependabot.
- Politique de divulgation responsable : [SECURITY.md](../SECURITY.md).

## 9. Protection des données personnelles (Mali)

- Minimisation : un enseignant ne voit pas le téléphone des parents, et un administrateur ne voit pas les enfants d'un parent scolarisés dans une autre école.
- Les données d'un établissement ne quittent jamais son périmètre, y compris sur son instance locale.
- L'exploitant doit accomplir les formalités prévues par la loi n°2013-015 du 21 mai 2013 relative à la protection des données à caractère personnel, auprès de l'APDP (Autorité de Protection des Données à caractère Personnel).

## Recommandations d'exploitation

1. Activer la double authentification pour tout le personnel administratif, et la proposer aux enseignants.
2. Vérifier chaque mois l'intégrité du journal d'audit, et tester une restauration chaque trimestre.
3. Placer le mini-PC de l'instance locale dans un local fermé, sur onduleur, avec chiffrement du disque (LUKS).
4. Révoquer immédiatement le jeton d'une instance locale volée ou remplacée.
5. Activer la protection de branche `main` sur GitHub et l'alerte de secrets (*secret scanning*).
