# Service Hébergement

Hébergement possède la capacité et arbitre atomiquement chaque allocation, en
plus du cycle de vie technique d’une salle : création idempotente par
identifiant, adresse de jeu, état de préparation et arrêt confirmé. Son
inventaire est persistant dans SQLite; `BEGIN IMMEDIATE` sérialise les demandes
concurrentes dans l’instance active.

## API

- `GET /health`
- `POST /rooms/{roomId}` avec `{"delayMs":1800}` → `201` allouée, `200` déjà existante, `409 capacity_unavailable` si pleine
- `GET /rooms/{roomId}` → `preparing` ou `ready`
- `DELETE /rooms/{roomId}` → arrêt confirmé puis capacité libérée, idempotent
- `GET|POST /rooms/{roomId}/...` → endpoints du jeu Relais

Un échec définitif de fourniture, s’il est signalé, utilise `422
{"error":{"code":"provisioning_failed","message":"..."}}`. Location distingue
ce résultat d’une panne temporaire et ne rembourse qu’après cette décision.

Une salle n’est annoncée prête que lorsque son état passe à `ready`; le health
du jeu répond alors `200`. Les allocations actives et leur état de préparation
sont restaurés après redémarrage. La progression du jeu reste en mémoire et
repart à zéro, comme dans la démo existante.

## Messages RabbitMQ

Quand `RABBITMQ_ENABLED=true`, Hébergement consomme `hosting.allocate` et
publie `hosting.allocated`, `hosting.capacity_refused` ou
`hosting.provisioning_failed`. L’allocation passe par la même transaction
SQLite que l’API HTTP; la décision de capacité est donc partagée entre les deux
modes.

## Configuration et exécution

- `PORT` (8083), `HOST` (0.0.0.0)
- `DATABASE_PATH` (par défaut `./data/hebergement.sqlite`)
- `CAPACITY` (1)
- La passerelle Traefik expose le jeu sous `/rooms`; le port du service n’est pas publié sur l’hôte.

Depuis la racine : `node projet/services/hebergement/server.mjs`.
