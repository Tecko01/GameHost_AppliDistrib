# Service Location

Location possède les offres, le prix figé, les demandes et leur historique.
Elle orchestre la réservation, mais ne possède ni ne décide de la capacité.
Elle débite d’abord avec Facturation, puis demande une allocation à Hébergement.

Si Facturation est indisponible, la demande attend avant tout débit. Si
Hébergement est temporairement indisponible après le débit, elle reste en
attente sans expiration automatique et réessaie l’allocation avec le même
identifiant. Un refus définitif déclenche un remboursement idempotent.

## API

- `GET /health`
- `GET /offers`
- `POST /reservations` avec `customerId`, `offerId`, `requestId`
- `GET /reservations/{reservationId}`
- `POST /reservations/{reservationId}/close` avec `customerId`
- `GET /customers/{customerId}/reservations?cursor=0&limit=20`

La création renvoie `201` si la salle est prête, `202` si elle est en attente ou
en préparation, `402` si le solde est insuffisant, `409` si Hébergement refuse
la capacité (après remboursement) ou si une clé d’idempotence est réutilisée
pour une autre offre, et `502` après un échec définitif d’Hébergement et
compensation du débit. Une demande
répétée avec la même clé retrouve la même location. Le prix vient de l’offre,
jamais du client.

Les appels internes sont `POST /charges` vers Facturation, puis
`POST /rooms/{reservationId}` vers Hébergement. `409 capacity_unavailable` et
`422 provisioning_failed` déclenchent `POST /refunds`; après une erreur de
fourniture, Location attend également la confirmation de libération. Une
indisponibilité temporaire laisse la location en attente. La fermeture appelle
`DELETE /rooms/{reservationId}`; Hébergement ne libère la capacité qu’après
l’arrêt effectif. Les erreurs utilisent
`{"error":{"code":"...","message":"..."}}`.

## Configuration et exécution

- `PORT` (8080), `HOST` (0.0.0.0)
- `DATABASE_PATH` (par défaut `./data/location.sqlite`)
- `ROOM_READY_DELAY_MS` (1800)
- `BILLING_URL`, `HOSTING_URL`, `PUBLIC_HOSTING_URL`

Depuis la racine : `node projet/services/location/server.mjs`.
