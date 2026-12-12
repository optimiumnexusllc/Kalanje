# Politique de sécurité

## Signaler une vulnérabilité

N'ouvrez **pas** de ticket public. Écrivez à **security@kalanje.com** ou utilisez
« Report a vulnerability » (onglet *Security* du dépôt GitHub), en indiquant la description, les étapes de
reproduction et l'impact estimé. Accusé de réception sous 72 h, correctif prioritaire pour toute faille
exposant des données d'élèves ou de familles.

## Versions maintenues

Seule la dernière version publiée reçoit les correctifs de sécurité.

## Mesures en place

Voir [docs/SECURITE.md](docs/SECURITE.md) : cloisonnement par Row-Level Security PostgreSQL, rôle applicatif
sans privilège, double authentification, révocation instantanée des sessions, détection de vol de jeton,
journal d'audit chaîné SHA-256, contrôle du contenu des fichiers, chiffrement des secrets au repos,
synchronisation authentifiée et limitée au périmètre de chaque établissement.
