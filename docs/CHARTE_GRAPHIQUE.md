# Charte graphique Kalanjɛ

Cette charte décrit l’identité **par défaut** de la plateforme. Chaque établissement peut la remplacer par la sienne
(voir [Marque blanche](MARQUE_BLANCHE.md)) : tous les écrans sont construits sur les mêmes jetons de design, ce qui garantit
qu’une autre marque reste cohérente et lisible.

## 1. Nom et ton

**Kalanjɛ**, prononcé « ka-lan-djè » : *kalan* (l’étude) et *jɛ* (l’union), soit **« l’union pour l’étude »**. L’établissement,
les parents et les élèves se réunissent autour de la réussite de chaque enfant.

- Le nom s’écrit avec la lettre **ɛ** du bambara. Quand ce caractère n’est pas disponible (adresse web, expéditeur SMS), on écrit **Kalanje**.
- Signature : *L’école, les parents et les élèves, ensemble.*
- Ton : clair, chaleureux, respectueux. On s’adresse aux parents par « vous ». Les phrases sont courtes, sans jargon technique,
  et lisibles par une famille peu habituée au numérique.
- Les messages d’erreur disent ce qui s’est passé **et** ce qu’il faut faire.

## 2. Logo

Un livre ouvert sous un soleil levant : le savoir qui éclaire et la prospérité qui vient. Il est fourni dans `apps/*/public/logo.svg`.

- Zone de protection : la moitié de la hauteur du logo, de chaque côté.
- Taille minimale : 24 px à l’écran.
- On ne déforme pas le logo, on ne change pas ses couleurs et on ne le place pas sur une photo chargée sans fond.

## 3. Couleurs

| Rôle | Couleur | Hex | Usage |
|---|---|---|---|
| Principale | Émeraude | `#047857` | Boutons, liens, éléments actifs. Le savoir et la croissance |
| Profonde | Émeraude nuit | `#064e3b` | Barre latérale, en-têtes, page de connexion |
| Accent | Or | `#d4a017` | Badges, repères, mise en avant. La prospérité et l’abondance |
| Fond | Ardoise très claire | `#f8fafc` | Fond des pages |
| Surface | Blanc | `#ffffff` | Cartes, fenêtres |
| Réussite | Vert | `#059669` | Notes au-dessus de la moyenne, paiements reçus |
| Alerte | Ambre | `#d97706` | Retards, échéances proches |
| Erreur | Rouge | `#dc2626` | Absences non justifiées, impayés, erreurs |

La couleur principale génère automatiquement une palette de 11 nuances (50 à 950) utilisée pour les fonds légers,
les bordures et les états de survol.

**Règle de lisibilité** : texte des boutons et de la barre latérale ≥ 4,5:1, liens et icônes sur le fond ≥ 3:1, texte sur l’accent ≥ 4,5:1.
Le studio de personnalisation vérifie ces contrastes en direct.

## 4. Typographie

- **Inter** (variable), embarquée : lisible en petite taille, excellente couverture des caractères latins (é, ɛ, ŋ…).
  L’arabe utilise la police du système (Noto Naskh Arabic en repli).
- Titres : graisse 600, interlettrage légèrement resserré. Champs de saisie agrandis sur téléphone pour le confort de frappe.
- Les nombres (notes, montants) utilisent la virgule décimale et l’espace pour les milliers : **14,62/20**, **75 000 FCFA**.

## 5. Formes et motif

- Arrondis doux (8 à 12 px), ombres légères, bordures fines en ardoise.
- **Motif bogolan** : un réseau discret de losanges, de points et de traits inspiré des tissus maliens. Il apparaît en filigrane
  (7 à 8 % d’opacité) sur les grandes surfaces colorées : page de connexion, bandeau d’accueil, en-tête de l’espace parents.
- Un trait d’or de 56 px souligne les accroches.

## 6. Composants

| Composant | Règle |
|---|---|
| Bouton principal | Fond couleur principale, texte calculé pour le contraste. Un seul par zone d’action |
| Bouton d’accent | Fond or : réservé aux actions de mise en avant (enregistrer la marque, alerte à traiter) |
| Carte | Fond surface, bordure ardoise 200, arrondi xl, ombre douce |
| Badge | Fond très clair et texte foncé de la même teinte |
| Barre latérale | Couleur profonde ; l’élément actif porte un trait d’or à gauche |
| Couleurs des enfants | Chaque enfant d’une famille a sa couleur (vert, rose, ocre, bleu, violet, cyan) pour se repérer d’un coup d’œil |

## 7. Accessibilité et contexte malien

- Contrastes AA, grandes zones tactiles sur téléphone, focus clavier visible, animations désactivées si l’utilisateur le demande.
- Écrans pensés pour des téléphones Android d’entrée de gamme et des connexions lentes : aucune police ni image distante, pages légères.
- Les SMS sont courts, sans caractère spécial superflu, signés par l’établissement.

## 8. Préréglages de marque

Huit palettes prêtes à l’emploi sont proposées aux établissements : **Émeraude & or** (Kalanjɛ), **Fleuve Niger**, **Terre de Djenné**,
**Bogolan**, **Indigo de Ségou**, **Coucher sur le Sahel**, **Médersa** et **Institutionnel**.
