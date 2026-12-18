# Service Hébergement

Hébergement possède le cycle de vie technique d’une salle : création idempotente
par identifiant, adresse de jeu, état de préparation et arrêt confirmé. Dans la
variante A, il ne décide pas qui obtient la capacité commerciale; Location prend
cette décision et lui demande de fournir une salle.

## API

- `GET /health`
- `POST /rooms/{roomId}` avec `{"delayMs":1800}` → `201` créée, `200` déjà existante
- `GET /rooms/{roomId}` → `preparing` ou `ready`
- `DELETE /rooms/{roomId}` → arrêt confirmé, idempotent
- `GET|POST /rooms/{roomId}/...` → endpoints du jeu Relais

Un échec définitif de fourniture, s’il est signalé, utilise `422
{"error":{"code":"provisioning_failed","message":"..."}}`. Location distingue
ce résultat d’une panne temporaire et ne rembourse qu’après cette décision.

Une salle n’est annoncée prête que lorsque son état passe à `ready`; le health
du jeu répond alors `200`. Après un redémarrage d’Hébergement, Location détecte
l’absence de la salle et maintient la réservation en attente jusqu’à sa
recréation. La progression du jeu est en mémoire, comme dans la démo existante.

## Configuration et exécution

- `PORT` (8083), `HOST` (0.0.0.0)
- Le port public local est configuré par `HEBERGEMENT_PORT` dans Compose.

Depuis la racine : `node projet/services/hebergement/server.mjs`.
