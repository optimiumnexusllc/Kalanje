# Paiement en ligne (mobile money et cartes)

Les familles règlent les frais de scolarité depuis le portail des parents ou l’application mobile. Le paiement est confirmé sur
la page sécurisée de l’opérateur ; **Kalanjɛ ne voit jamais le code secret du payeur**. Dès que l’opérateur confirme, le
paiement est enregistré, le **reçu officiel** est numéroté et un SMS de confirmation part aux responsables de l’élève.

## 1. Connecteurs

| Clé | Nom | Type | Moyens | Notes |
|---|---|---|---|---|
| `ORANGE_MONEY` | Orange Money Web Payment | Opérateur | Orange Money | Jeton OAuth, `webpayment` (`pay_token`, `payment_url`, `notif_token`), vérification par `transactionstatus`. En bac à sable, la devise est `OUV`. |
| `WAVE` | Wave Checkout API | Opérateur | Wave | `POST /v1/checkout/sessions` → `wave_launch_url` ; statut par `GET /v1/checkout/sessions/:id` ; signature `Wave-Signature` (HMAC-SHA256). |
| `CINETPAY` | CinetPay | Agrégateur | Orange Money, Moov Money, Wave, cartes | `POST /v2/payment` puis `POST /v2/payment/check` ; en-tête `x-token` (HMAC). |
| `PAYDUNYA` | PayDunya | Agrégateur | Orange Money, Moov Money, Wave, cartes | Facture `checkout-invoice/create` puis `confirm/{token}` ; `hash` = SHA-512 de la clé principale. |
| `FLUTTERWAVE` | Flutterwave | Agrégateur | Mobile money francophone, cartes | `POST /v3/payments` puis `verify_by_reference` ; en-tête `verif-hash`. |
| `GENERIC_HTTP` | Passerelle HTTP générique | Sur mesure | Moov Money, Sama Money, banque… | URL de création et de statut, modèle de corps JSON à variables, chemins de réponse, valeurs « réussi/échoué », signature HMAC. |
| `SIMULATOR` | Simulateur | Test | Tous | Page de paiement simulée ; interdit en production. |

Un même moyen (ex. Orange Money) peut être couvert par plusieurs passerelles : la mieux classée (ordre d’affichage) l’emporte.

## 2. Paramétrage (console › Paiement en ligne)

1. **Connecter un moyen de paiement** : choisir le connecteur, saisir les identifiants marchands (chiffrés AES-256-GCM, affichés
   masqués `••••1234`), choisir **bac à sable** ou **production** (HTTPS obligatoire pour les URL en production).
2. **Moyens proposés**, **frais** (absorbés par l’établissement ou répercutés : pourcentage + montant fixe), montants minimum et
   maximum, paiement partiel, validité d’une demande (5 à 1 440 min), ordre d’affichage.
3. **Tester la connexion** (authentification réelle auprès de l’opérateur).
4. Déclarer l’**URL de notification** affichée dans l’espace marchand de l’opérateur (bouton « Régénérer » en cas de fuite).
5. Vérifier l’**aperçu côté familles**.

## 3. Parcours et sécurité

```
Parent ─► POST /api/parent/children/:id/pay ─► demande créée (PENDING) ─► opérateur ─► page de paiement
Opérateur ─► POST /api/public/pay/webhook/:passerelle/:secret ─► journalisé, signature contrôlée
         └► vérification serveur à serveur du statut ET du montant ─► SUCCEEDED ─► paiement + reçu + SMS
Toutes les 2 min : rapprochement des demandes en attente (notifications perdues), clôture des demandes expirées
```

- Le retour du navigateur et la notification **ne font jamais foi** : seul le statut relu chez l’opérateur valide le paiement.
- Montant encaissé inférieur au montant attendu → paiement refusé (tentative de falsification).
- Finalisation sous verrou de ligne : notifications répétées ou simultanées → **un seul reçu**.
- Anti-doublon : une demande en cours pour le même frais et le même montant est réutilisée.
- Montant borné par le reste à payer (global ou du frais choisi) ; passerelle d’un autre établissement refusée.
- Journal complet par transaction (création, notifications avec résultat de signature, vérifications, issue).

## 4. API

| Méthode | Chemin | Rôle |
|---|---|---|
| GET | `/api/payments-online/catalog` | Connecteurs et moyens |
| GET/POST/PATCH/DELETE | `/api/payments-online/gateways[/:id]` | Passerelles de l’établissement |
| POST | `/api/payments-online/gateways/:id/test` · `/rotate-webhook` | Test de connexion · nouveau secret |
| GET | `/api/payments-online/transactions` · `/stats` · `/preview` | Suivi |
| POST | `/api/payments-online/transactions/:id/verify` | Vérification manuelle |
| GET | `/api/parent/children/:id/pay-options` | Moyens, frais à régler |
| POST | `/api/parent/children/:id/pay` | Démarrer un paiement |
| GET/POST | `/api/parent/online-payments/:ref[/check]` | Statut / vérification |
| POST | `/api/public/pay/webhook/:gid/:secret` | Notifications des opérateurs (corps brut) |

Tests : `apps/backend/tests/payments.test.ts` (16 tests : chiffrement, cloisonnement, simulateur, signature Wave valide et
invalide, montant falsifié, idempotence, rapprochement).
