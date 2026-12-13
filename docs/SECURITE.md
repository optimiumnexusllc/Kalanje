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

**Comptes parents partagés entre établissements.** Un même parent peut avoir des enfants dans plusieurs écoles. Pour qu'une école ne puisse pas
s'emparer de ce compte (et accéder aux enfants inscrits ailleurs) :

- la recherche d'un parent existant renvoie une identité **masquée** quand il est suivi par une autre école ;
- le rattachement d'un tel compte exige le **code d'accord** à 6 chiffres envoyé sur le téléphone du parent (15 minutes, 5 essais, usage unique) ;
- la réinitialisation du mot de passe et la modification du téléphone, de l'e-mail ou de l'activation sont **refusées** à une école seule :
  le parent utilise « Mot de passe oublié » (code reçu sur son propre téléphone) ou le super-administrateur intervient.

**Intégrité pédagogique et financière.**

- Une période clôturée fige les notes, les évaluations et les appréciations ; seule l'administration peut corriger, et chaque correction est tracée.
- Le barème d'une évaluation ne peut pas descendre sous une note déjà saisie.
- Une annonce ne peut pas être élargie après publication au-delà de ce que son auteur pouvait cibler.
- Un paiement ne peut viser qu'un frais de l'établissement concernant l'élève ; la numérotation des reçus est sérialisée (aucun doublon, même avec plusieurs caisses).
- Les ressources programmées (corrigés, sujets) et leurs pièces jointes restent invisibles des familles avant leur date de publication.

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
- Les envois sont reçus **avant** l'ouverture de la transaction : un envoi lent (réseau mobile) n'immobilise pas de connexion à la base.
- Exports CSV protégés contre l'injection de formules (cellules commençant par `=`, `+`, `-`, `@` neutralisées).

## 5. Transport et en-têtes

- HTTPS obligatoire. Caddy fournit les certificats Let's Encrypt ; les sous-domaines d'établissements et les domaines personnalisés vérifiés reçoivent les leurs à la demande, et uniquement s'ils existent. HSTS avec preload.
- Le contrôle d'autorisation des certificats a sa propre limite de débit : une rafale de noms inventés ne peut pas bloquer l'émission des certificats légitimes.
- Instance locale : HTTPS par autorité de certification interne.
- En-têtes : CSP stricte (`default-src 'self'`, `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cache-Control: no-store` sur l'API.
- CORS en liste blanche explicite (le joker `*` est refusé en production).

## 6. Synchronisation

- Chaque instance locale possède un jeton unique de 320 bits, stocké haché, révocable immédiatement en cas de vol du matériel.
- **Enrôlement par code à usage unique** (≈ 80 bits, 24 h, haché en base, 10 tentatives par 15 min et par adresse) : l'installateur l'échange en HTTPS
  contre sa configuration ; un **nouveau** jeton est alors généré et l'ancien invalidé. La clé de chiffrement commune n'est jamais copiée à la main.
- Périmètre vérifié côté central pour **chaque** changement reçu (les déclencheurs et clés étrangères étant suspendus pendant l'application, ces contrôles sont la barrière) :
  - la clé annoncée est bien celle de la ligne écrite ;
  - la ligne existante, si elle existe, appartient à l'établissement de l'instance ;
  - **chaque clé étrangère** désigne une ligne du même établissement (ou une ligne acceptée dans le même lot) ; un rattachement parent ne peut viser qu'un compte parent ;
  - pas de compte super-admin, pas de personnel d'une autre école, pas de changement de rôle, pas d'origine usurpée ;
  - l'identité d'un parent créé par une autre école (téléphone, e-mail, mot de passe, double authentification) n'est pas modifiable ;
  - le journal d'audit est en ajout seul ; un chemin de fichier ne peut ni être réutilisé ni changer.

  Les refus sont journalisés dans les conflits de synchronisation.
- Seuls les comptes **parents** liés à l'établissement descendent vers une instance locale, jamais un compte d'administration d'une autre école.
- Liste blanche des tables, clés validées (UUID) et requêtes paramétrées.

## 7. Marque blanche

- Images de marque : PNG, JPEG, WebP ou ICO uniquement, type déterminé par la signature binaire (le SVG, qui peut contenir du script, est refusé), taille limitée, servies avec `nosniff` et `CSP: sandbox`.
- CSS personnalisé assaini côté serveur (`@import`, `url()`, expressions, `javascript:` retirés), désactivé par défaut pour les établissements.
- Domaines personnalisés : certificat émis uniquement après preuve de propriété (enregistrement TXT) ; les sous-domaines de la plateforme sont refusés.
- Les droits fixés par la plateforme sont appliqués par le serveur ; la signature et le cachet ne figurent jamais dans le thème public.
- Voir [Marque blanche](MARQUE_BLANCHE.md#6-sécurité).

## 8. Infrastructure

- Installation et mises à jour automatisées (`install.sh`, `kalanjectl`) : secrets générés sur le serveur, jamais affichés ni régénérés, fichier `.env` en 600 ; identifiants initiaux lisibles par root uniquement ; sauvegarde avant chaque mise à jour et retour arrière automatique.

- Conteneurs non-root, système de fichiers en lecture seule, `no-new-privileges`, toutes les capacités Linux retirées.
- Base de données sur un réseau Docker **interne** (jamais exposée).
- Script de durcissement du VPS : SSH par clé uniquement, pare-feu UFW, fail2ban, mises à jour de sécurité automatiques, paramètres noyau.
- Sauvegardes quotidiennes **chiffrées** (AES-256, PBKDF2 600 000 itérations), rotation sur 30 jours, copie hors site possible (rclone).
- Démarrage refusé en production si un secret est faible ou absent.

## 9. Chaîne logicielle (GitHub)

- Intégration continue : tests de sécurité, de RLS et de synchronisation sur une vraie base PostgreSQL à chaque commit.
- CodeQL (analyse statique `security-extended`), `npm audit`, Gitleaks (secrets commités), Dependabot.
- Politique de divulgation responsable : [SECURITY.md](../SECURITY.md).

## 10. Protection des données personnelles (Mali)

- Minimisation : un enseignant ne voit pas le téléphone des parents, et un administrateur ne voit pas les enfants d'un parent scolarisés dans une autre école.
- Les données d'un établissement ne quittent jamais son périmètre, y compris sur son instance locale.
- L'exploitant doit accomplir les formalités prévues par la loi n°2013-015 du 21 mai 2013 relative à la protection des données à caractère personnel, auprès de l'APDP (Autorité de Protection des Données à caractère Personnel).

## Recommandations d'exploitation

1. Activer la double authentification pour tout le personnel administratif, et la proposer aux enseignants.
2. Vérifier chaque mois l'intégrité du journal d'audit, et tester une restauration chaque trimestre.
3. Placer le mini-PC de l'instance locale dans un local fermé, sur onduleur, avec chiffrement du disque (LUKS).
4. Révoquer immédiatement le jeton d'une instance locale volée ou remplacée.
5. Activer la protection de branche `main` sur GitHub et l'alerte de secrets (*secret scanning*).

## Revue de sécurité et d’accessibilité (décembre 2026)

Revue structurée des modules paiement en ligne, canaux de communication et espace élève (autorisations route par route,
rendu côté navigateur, dépendances npm, chaîne de construction). Corrections apportées :

| Gravité | Constat | Correction |
|---|---|---|
| Élevée | Simulateur et comptes de test des opérateurs utilisables par les familles en production : un parent pouvait solder ses frais sans argent réel | Bac à sable réservé à l’administration en production ; `PAYMENT_SANDBOX_FOR_FAMILIES=true` uniquement sur un serveur de démonstration |
| Élevée | Falsification de requêtes côté serveur (SSRF) : URL de passerelles (paiement, SMS, Signal) saisies par un établissement pouvant viser la base, les conteneurs ou l’API de métadonnées | `lib/netguard.ts` : schéma http(s), résolution DNS contrôlée, adresses internes et de bouclage refusées, adresses privées seulement pour les équipements de l’école sur une instance locale, aucune redirection suivie, réponse bornée à 1 Mo |
| Élevée | Injection de script dans la fenêtre d’impression des accès élèves (noms d’élèves interpolés dans du HTML, même origine que la console) | Construction par le DOM (`textContent`) |
| Moyenne | Page de paiement renvoyée par un opérateur ouverte sans contrôle (`javascript:`, `data:`) | Contrôle serveur (`safeCheckoutUrl`) et contrôle dans le portail et l’application |
| Moyenne | Copie d’exercice complétée après la durée limite ou la fermeture (et donc après publication du corrigé) | Hors délai : seules les réponses enregistrées à temps sont corrigées, sauvegarde refusée |
| Moyenne | Identifiants élèves pouvant entrer en collision entre écoles et bloquer la synchronisation | Code de l’établissement intégré à l’identifiant |
| Faible | Champs d’identifiants marchands non déclarés stockés | Seuls les champs du connecteur sont conservés |

Accessibilité (WCAG 2.2 AA) : fenêtres modales `role="dialog"` avec focus piégé et rendu au déclencheur, lien « Aller au
contenu », messages d’erreur `role="alert"`, notifications `aria-live`, 48 contrôles de formulaire nommés, boutons-icônes
et interrupteurs nommés, lignes de tableau cliquables accessibles au clavier, contrastes relevés (gris, vert, orange,
rouge) au-dessus de 4,5:1.

Audit dynamique (axe-core 4, règles WCAG 2.0/2.1/2.2 A et AA) sur 26 écrans rendus — console (11 pages et connexion),
portail parents (7) et espace élève (7) : **0 violation**. Points corrigés lors de ce passage : couleurs de matières
assombries automatiquement jusqu’à 4,6:1 lorsqu’elles servent de texte (`ink()`), passerelles désactivées grisées sans
opacité globale, pastilles d’état du studio de marque, texte blanc translucide sur bandeaux de marque, champ du studio
sans nom accessible.

Application mobile : rôles (`button`, `link`, `tab`, `radio`, `alert`), états (`selected`, `checked`, `expanded`,
`disabled`, `busy`) et noms sur tous les éléments tactiles et champs de saisie, zones tactiles élargies (`hitSlop`) pour
les liens texte et icônes, bandeau hors connexion et confirmations annoncés (`accessibilityLiveRegion`), compteur de
notifications non lues vocalisé, gris et vert de texte relevés au-dessus de 4,5:1. Les couleurs d’état et la couleur principale choisies
par une école (marque blanche) sont assombries à l’application du thème si elles seraient illisibles en texte ; toutes les
teintes de l’application sont regroupées dans la palette `C` (plus aucune couleur codée en dur dans les écrans).

Restent à faire par une personne : parcours complet avec un lecteur d’écran (NVDA, VoiceOver, TalkBack).

Dépendances : aucune vulnérabilité dans l’API, la console et le portail (`npm audit --omit=dev`) ; 3 alertes modérées dans
l’outillage de construction d’Expo (`@expo/fingerprint`, `minimatch`), non embarqué dans l’application, à résorber avec la
prochaine version d’Expo SDK.

## Audit OWASP Top 10:2025 (décembre 2026)

Revue des dix catégories sur l’API, la console, le portail, l’application mobile, la base de données, les conteneurs
et la chaîne d’intégration. Chaque constat confirmé a été reproduit, corrigé, puis couvert par un test.

| Catégorie | Gravité | Constat | Correction |
|---|---|---|---|
| A01 Contrôle d’accès | Moyenne | Une école pouvait rattacher à ses classes l’enseignant, la matière ou l’année d’une autre école (les clés étrangères ignorent la RLS) | Migration 0009 : 23 déclencheurs `assert_same_school` vérifient chaque référence saisie (classes, matières, notes, devoirs, frais, paiements, espace élève…) ; tentative journalisée `CROSS_TENANT_REFERENCE` |
| A01 Contrôle d’accès (CWE-22) | Moyenne | Le port du modem SMS acceptait `/dev/../chemin` : un administrateur d’établissement pouvait faire écrire des commandes AT dans un fichier du serveur (volumes inscriptibles) | Liste fermée de noms de ports série, refus de `..`, cible réelle sous `/dev` et périphérique caractère obligatoire |
| A06 Conception | Moyenne | Bombardement de SMS par « Mot de passe oublié » : la limite par compte se contournait en écrivant le numéro autrement (`+223 76-12…`) | Clé de limitation normalisée comme la recherche du compte, et au plus 3 codes par heure et par compte, en base |
| A07 Authentification | Moyenne | Code de double authentification rejouable pendant sa fenêtre de 90 s | Dernier intervalle accepté mémorisé (`mfa_last_step`), mise à jour conditionnelle |
| A07 Authentification | Faible | Un compte bloqué répondait « bloqué » (403) : l’existence du compte se devinait | Même réponse et même temps de calcul qu’un mot de passe faux |
| A07 Authentification | Faible | Deux rafraîchissements simultanés avec le même jeton ouvraient deux sessions | Consommation atomique du jeton |
| A10 Conditions exceptionnelles | Faible | Si la validation finale de la transaction échouait, l’API répondait quand même « succès » | Réponse 500 explicite ; traitements de fond (paiements) en erreur |
| A08 Intégrité | Faible | Actions GitHub référencées par étiquettes modifiables, y compris la publication des images | Actions figées par empreinte de commit, mises à jour par Dependabot |

Vérifié sans constat : chiffrement (bcrypt 12, AES-256-GCM, JWT HS256 avec émetteur, audience et type), injections
(requêtes paramétrées, aucune commande système construite à partir de saisies), XSS (aucun `innerHTML`, CSP stricte),
envois de fichiers (signatures binaires, SVG refusé), dépendances (`npm audit` : 0 vulnérabilité sur l’API, la console
et le portail), conteneurs (utilisateur non privilégié, système de fichiers en lecture seule, capacités retirées),
contrats d’API entre le serveur et les applications (aucun écart).

Limites : revue statique et essais sur l’instance de développement ; en-têtes réellement servis, règles du pare-feu
et alertes de supervision à vérifier sur le serveur de production ; test d’intrusion externe recommandé avant la mise
en service.
