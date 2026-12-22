# Service Facturation

Ce service possède les soldes des comptes et le journal des débits/remboursements.
Le montant est toujours fourni par le service Location, jamais par le navigateur.
Chaque opération utilise un `operationId` stable : rejouer la même demande ne
répète pas le mouvement financier. Un débit refusé est également mémorisé.

## Contrat HTTP

- `GET /health` → `200 {"ready":true,"service":"facturation"}`
- `GET /accounts/{customerId}` → `200 {"customerId":"Sam","balance":1000}`
- `POST /charges` → débit ou `409 insufficient_funds`
- `POST /refunds` → remboursement complet du débit initial, une seule fois

Les demandes de débit et de remboursement ont la forme suivante :

```json
{
  "operationId": "reservation-id-charge",
  "reservationId": "reservation-id",
  "customerId": "Sam",
  "amount": 300
}
```

Le remboursement exige la même réservation, le même compte et le montant exact
du débit confirmé. Les erreurs utilisent `{"error":{"code":"...","message":"..."}}`.

## Messages RabbitMQ

Quand `RABBITMQ_ENABLED=true`, Facturation consomme les commandes
`billing.charge` et `billing.refund`, puis publie respectivement
`billing.charged` ou `billing.charge_declined`, et `billing.refunded`.
Les opérations utilisent les mêmes identifiants stables et le même stockage que
les routes HTTP.

## Configuration et exécution

- `PORT` (8081), `HOST` (0.0.0.0)
- `DATABASE_PATH` (par défaut `./data/facturation.sqlite`)
- `INITIAL_BALANCES` (JSON; valeurs de démo par défaut : Sam 1000, Lou 1000, Alex 250)

Depuis la racine du dépôt : `node projet/services/facturation/server.mjs`.
