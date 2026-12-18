# Service Location

Location possède les offres, le prix figé, les demandes, leur historique et la
capacité commerciale. C’est le seul service qui décide qui obtient la dernière
place. La décision est protégée par une transaction SQLite `BEGIN IMMEDIATE`.

Une demande retient la capacité pendant le débit et la préparation. Si
Facturation ou Hébergement est temporairement indisponible, elle reste en
attente et est réessayée; aucune expiration automatique ne libère la place.

## API

- `GET /health`
- `GET /offers`
- `POST /reservations` avec `customerId`, `offerId`, `requestId`
- `GET /reservations/{reservationId}`
- `POST /reservations/{reservationId}/close` avec `customerId`
- `GET /customers/{customerId}/reservations?cursor=0&limit=20`

La création renvoie `201` si la salle est prête, `202` si elle est en attente ou
en préparation, `402` si le solde est insuffisant, `409` si la capacité est
prise ou si une clé d’idempotence est réutilisée pour une autre offre, et `502`
après un échec définitif d’Hébergement et compensation du débit. Une demande
répétée avec la même clé retrouve la même location. Le prix vient de l’offre,
jamais du client.

Les appels internes sont `POST /charges` vers Facturation, puis
`POST /rooms/{reservationId}` vers Hébergement. Un résultat définitif
`422 provisioning_failed` d’Hébergement déclenche `POST /refunds`; la capacité
reste retenue tant que le remboursement n’est pas confirmé. Une indisponibilité
temporaire laisse la location en attente. La fermeture appelle
`DELETE /rooms/{reservationId}` et Location ne libère sa capacité qu’après la
confirmation d’arrêt. Les erreurs utilisent
`{"error":{"code":"...","message":"..."}}`.

## Configuration et exécution

- `PORT` (8080), `HOST` (0.0.0.0)
- `DATABASE_PATH` (par défaut `./data/location.sqlite`)
- `CAPACITY` (1), `ROOM_READY_DELAY_MS` (1800)
- `BILLING_URL`, `HOSTING_URL`, `PUBLIC_HOSTING_URL`

Depuis la racine : `node projet/services/location/server.mjs`.
