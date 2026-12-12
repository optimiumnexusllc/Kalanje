# Marque blanche

Kalanjɛ peut être distribuée **sous la marque d’un établissement, d’un réseau d’écoles, d’un revendeur ou d’une institution**.
Le nom, les couleurs, les polices, les logos, la page de connexion, les bulletins, les reçus, les SMS, les e-mails, l’application installable et l’adresse web changent.
Le moteur, la sécurité et les données restent les mêmes.

![Une plateforme, trois marques](captures/23-multi-marques.png)

## 1. Trois niveaux, avec héritage

| Niveau | Qui le règle | Portée |
|---|---|---|
| **Kalanjɛ** (valeurs par défaut) | — | Point de départ, toujours présent |
| **Plateforme** | Super-administrateur (revendeur, réseau, ministère) | Tous les établissements, et ce que chacun a le droit de changer |
| **Établissement** | Direction de l’établissement | Sa console, son espace parents, ses documents, ses SMS, son domaine |

Chaque réglage est soit **hérité** du niveau supérieur, soit **personnalisé**. Dans le studio, un badge « Personnalisé » permet de revenir à la valeur héritée en un clic.
Si la plateforme change sa couleur, tous les établissements qui n’ont pas choisi la leur suivent automatiquement.

## 2. Le studio de personnalisation

Console → **Gestion › Personnalisation**. Toute modification s’affiche immédiatement dans un **aperçu en direct**, sans rien enregistrer. Cinq vues sont disponibles :
la console, la page de connexion, l’espace parent sur téléphone, un bulletin PDF et un SMS.

| Rubrique | Réglages |
|---|---|
| Identité | Nom de la plateforme, nom court, slogan, présentation, téléphone et e-mail d’assistance, site web, conditions d’utilisation, politique de confidentialité, mention « Propulsé par Kalanjɛ » |
| Couleurs | 8 préréglages inspirés du Mali, couleur principale (palette de 11 nuances calculée automatiquement), accent, style de barre latérale (marque, sombre, claire, libre), fonds, couleurs d’état |
| Typographie et formes | 7 polices embarquées (Inter, Poppins, Nunito, Montserrat, Lato, Source Sans 3, système), police des titres, taille du texte, arrondis, densité, ombres |
| Logos et images | Logo, logo sur fond sombre, icône d’application, favicon, image de connexion, signature, cachet |
| Page de connexion | Mise en page (deux panneaux, centrée, photo plein écran), accroche, texte, message d’accueil des parents, nom de l’établissement |
| Bulletins et reçus | En-tête (bandeau, minimal, classique), couleur, signataire et qualité, pied de page (agrément, BP…), filigrane, logo |
| SMS et e-mails | Expéditeur SMS (3 à 11 caractères, norme des opérateurs), signature des SMS, nom d’expéditeur et signature des e-mails |
| Application installable | Nom, nom sous l’icône, couleur de la barre du téléphone (manifeste PWA servi dynamiquement) |
| Domaine personnalisé | Adresse propre à l’établissement, vérifiée par DNS, avec certificat HTTPS automatique |
| Avancé | CSS personnalisé assaini, export et import de la configuration en JSON (pour dupliquer une marque dans un réseau) |
| Droits des établissements | *Plateforme uniquement* : ce que chaque établissement peut personnaliser |
| Historique | Chaque enregistrement crée une version ; restaurer crée une nouvelle version, rien n’est perdu |

Le panneau **Lisibilité** vérifie en continu les contrastes (norme WCAG 2.1 AA) : texte des boutons, liens, barre latérale et badges.

## 3. Où la marque s’applique

| Surface | Ce qui change |
|---|---|
| Console d’administration | Couleurs, polices, formes, logo, nom, favicon, titre de l’onglet, page de connexion, CSS personnalisé |
| Espace parents (web) | Idem. La marque suit le **domaine** (domaine personnalisé ou `ecole.kalanje.com`), sinon l’**établissement de l’enfant consulté** : un parent dont les enfants sont dans deux écoles voit chaque école sous sa propre marque |
| Application installable (PWA) | Nom, icône, couleur, via `/api/public/manifest.webmanifest` |
| Application mobile | Couleurs, nom, logo. La marque est appliquée au démarrage depuis le cache local (même hors connexion) et actualisée en arrière-plan |
| Bulletins, reçus, emplois du temps (PDF) | Couleur, style d’en-tête, logo, signataire, signature, cachet, filigrane, pied de page, mention de la plateforme |
| SMS | Nom d’expéditeur et signature de l’établissement (voir ci-dessous : un nom n’est utilisé qu’une fois approuvé par les opérateurs) |
| E-mails | Nom d’expéditeur et signature (l’adresse technique reste celle de la plateforme, pour SPF et DKIM) |

Le thème est servi par `GET /api/public/theme`, mis en cache (ETag) et conservé localement : les écrans ne « clignotent » pas au chargement et l’instance locale de l’école
affiche la bonne marque sans Internet. Les polices sont embarquées, aucune ressource n’est chargée depuis un service tiers.

## 4. Nom d’expéditeur SMS

Un nom d’expéditeur alphanumérique (« LesEtoiles ») doit être enregistré auprès des opérateurs par le fournisseur SMS avant de
s’afficher sur les téléphones. Kalanjɛ gère ce cycle de bout en bout :

| État | Ce qui se passe | SMS envoyés sous |
|---|---|---|
| En attente | Demande créée automatiquement à l’enregistrement de la marque ; lettre de demande pré-remplie (PDF) téléchargeable | expéditeur de la plateforme, **signé du nom de l’école** |
| Chez le fournisseur | Transmise automatiquement si le fournisseur a une API (`SMS_SENDER_API_URL`), décision relevée toutes les 15 min | idem |
| Approuvé | Par le fournisseur (API) ou par le super-administrateur (*Expéditeurs SMS*) | **nom de l’école**, sans redémarrage |
| Refusé / retiré | Motif affiché à l’école, nouvelle demande possible | expéditeur de la plateforme, signé de l’école |

## 5. Domaine personnalisé

1. Studio › **Domaine personnalisé** › saisir l’adresse, par exemple `parents.mon-ecole.ml`.
2. Chez le fournisseur du domaine, créer les deux enregistrements affichés :

   | Type | Nom | Valeur |
   |---|---|---|
   | CNAME | `parents.mon-ecole.ml` | `parents.kalanje.com` |
   | TXT | `_kalanje.parents.mon-ecole.ml` | `kalanje-verification=<jeton>` |

3. Cliquer sur **Vérifier**. La propagation DNS peut prendre jusqu’à 24 heures.
4. À la première visite, Caddy demande à l’API si le domaine est autorisé (`/api/public/tls-allowed`) et obtient un certificat Let’s Encrypt.
   **Un domaine non vérifié n’obtient jamais de certificat.**

## 6. Sécurité

| Risque | Protection |
|---|---|
| Image piégée (SVG avec script, fichier déguisé) | Formats matriciels uniquement (PNG, JPEG, WebP, ICO), type déterminé par la **signature binaire**, 600 Ko max. (1,5 Mo pour l’image de connexion), servi avec `nosniff` et `CSP: sandbox` |
| CSS malveillant (exfiltration par `url()`, `@import`, expressions) | CSS assaini côté serveur, 12 Ko max., **désactivé par défaut** pour les établissements |
| Usage de l’image d’une autre école | Une configuration ne peut référencer que les images de son établissement (ou de la plateforme) |
| Usurpation de domaine | Certificat émis uniquement après preuve de propriété par enregistrement TXT ; les sous-domaines de la plateforme sont refusés |
| Contournement des droits | Les permissions de la plateforme sont appliquées **par le serveur** : une section interdite est ignorée et signalée, et une permission retirée cesse de s’appliquer aux configurations existantes |
| Fuite de la signature ou du cachet | Ils ne figurent jamais dans le thème public ; ils ne servent qu’aux PDF |
| Cloisonnement | Tables `brandings`, `brand_assets`, `branding_history`, `custom_domains` sous Row-Level Security ; chaque modification est inscrite au journal d’audit chaîné |
| Mode hybride | La marque de l’établissement et celle de la plateforme sont synchronisées vers l’instance locale de l’école |

## 7. API

| Méthode | Chemin | Rôle |
|---|---|---|
| GET | `/api/public/theme?host=` ou `?school=<id ou slug>` | Thème effectif (palette, contrastes, URL des images) |
| GET | `/api/public/manifest.webmanifest` | Manifeste de l’application installable |
| GET | `/api/public/brand-assets/:id` | Image de marque (cache immuable) |
| GET / PUT | `/api/branding?scope=school\|platform` | Lire ou enregistrer la configuration |
| POST | `/api/branding/reset` | Revenir à la marque héritée (nouvelle version) |
| GET | `/api/branding/history` · POST `/api/branding/restore/:id` | Versions et restauration |
| POST | `/api/branding/assets` (multipart : `kind`, `file`) | Dépôt d’une image |
| GET / POST / DELETE | `/api/branding/domains` · POST `/api/branding/domains/:id/verify` | Domaines personnalisés |
| GET | `/api/branding/sms-sender/letter.pdf` | Lettre de demande du nom d’expéditeur |
| GET · POST | `/api/branding/sms-senders` · `/:id/decision` · `/sync` | Registre des expéditeurs (super-administrateur) |

Exemple de configuration (format d’export du studio) :

```json
{
  "identity": { "productName": "Étoiles Connect", "shortName": "Étoiles", "tagline": "Former pour briller" },
  "colors": { "primary": "#3730a3", "accent": "#f59e0b", "sidebarStyle": "brand" },
  "typography": { "font": "Poppins", "headingFont": "Poppins" },
  "shape": { "radius": "xl" },
  "login": { "layout": "centered" },
  "documents": { "headerStyle": "minimal", "signatoryName": "Ousmane DIABATÉ", "signatoryTitle": "Le Directeur" },
  "communications": { "smsSender": "LesEtoiles", "smsSignature": "École Les Étoiles" }
}
```
