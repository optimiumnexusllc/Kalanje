# Canaux de communication

Console › **Canaux de communication** (direction) ; sans établissement sélectionné, le super-administrateur configure les canaux
**de la plateforme**, hérités par les établissements qui n’ont pas les leurs (ex. un bot Telegram commun).

## 1. Canaux

| Clé | Canal | Sans Internet | Paramètres |
|---|---|---|---|
| `SMS_HTTP` | Fournisseur SMS | | URL, jeton, en-tête, modèle JSON (`{{to}}`, `{{message}}`, `{{sender}}`) |
| `SMS_MODEM` | Modem GSM local | ✅ | Port série (`/dev/kalanje-modem` dans le conteneur), vitesse, code PIN, SMSC |
| `SMS_ANDROID` | Téléphone Android passerelle | ✅ | Adresse locale (`http://192.168.x.x:8080`), utilisateur, mot de passe |
| `WHATSAPP` | WhatsApp Business (Cloud API) | | Phone number ID, jeton permanent, modèle approuvé et langue |
| `TELEGRAM` | Bot Telegram | | Jeton BotFather (le nom du bot est lu au test) |
| `SIGNAL` | Signal (signal-cli-rest-api) | | URL de la passerelle, numéro expéditeur, jeton |

Sans canal SMS configuré, la passerelle définie à l’installation (`SMS_*`) reste utilisée.

## 2. Modem GSM : installation

1. Brancher la clé 3G/4G (Huawei E3372 en mode série, ZTE, SIMCom SIM800/SIM7600, Quectel EC25…) avec une puce Orange ou Moov
   **sans code PIN** ou avec son PIN renseigné dans la console.
2. `install.sh edge … --modem /dev/ttyUSB0` (ou détection automatique dans `/dev/serial/by-id`). Le port est transmis au
   conteneur sous `/dev/kalanje-modem` (`KALANJE_MODEM_DEVICE` dans `.env`).
3. Console › Canaux › Modem GSM local › port `/dev/kalanje-modem` › **Tester** : modèle, opérateur, niveau de signal, enregistrement
   réseau ; envoyer un message de test.

Dialogue AT : `AT`, `ATE0`, `AT+CPIN?`, `AT+CMGF=1`, `AT+CSCS="GSM"` ou `"UCS2"` (accents, arabe), `AT+CSMP`, `AT+CMGS`.
Message long : découpage en SMS numérotés « (1/2) ». Un seul dialogue à la fois par port.

## 3. Acheminement

Pour chaque type (absences, notes, devoirs, ressources, annonces, messages, paiements) : canaux cochés dans l’ordre
**Notification → WhatsApp → Telegram → Signal → SMS → E-mail**, et stratégie **sur tous les canaux** ou **en cascade**
(arrêt au premier envoi réussi). Options : SMS seulement pour les messages importants, voies SMS par ordre de préférence
(repli automatique), heures de silence (heure de Bamako), types urgents, plafond de SMS par parent et par jour.

Les parents choisissent leurs canaux (Mon compte › Recevoir les alertes, Messageries) : WhatsApp et Signal par consentement
explicite, Telegram par un code à usage unique de 30 minutes (`https://t.me/<bot>?start=<code>`).

## 4. Coupure d’Internet

Sur une instance locale, toutes les 30 s : si la dernière synchronisation réussie date de plus de *N* minutes (3 par défaut),
les notifications **urgentes** créées localement et pas encore transmises au central sont envoyées par le **modem** ou le
**téléphone Android**. Elles sont marquées `relayed_by = <instance>` ; ce marquage est synchronisé et le central ne les renvoie pas.

## 5. Journal et tests

Journal d’envoi (`message_deliveries`) : canal, statut (envoyé, échec, non envoyé), erreur, instance. Tests :
`apps/backend/tests/channels.test.ts` — modem GSM **simulé sur un pseudo-terminal** (`tests/fixtures/fake-modem.py`), UCS-2 et
découpage, liaison Telegram, consentement WhatsApp, cascade, heures de silence, plafond, relais hors connexion sans double envoi.
