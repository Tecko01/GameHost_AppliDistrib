# Observer une location avec Grafana LGTM

La pile locale LGTM regroupe Grafana, Loki, Tempo, Mimir et un collecteur
OpenTelemetry. Les trois services envoient leurs métriques, traces et journaux
sur un réseau Docker privé. Grafana est publié uniquement sur `127.0.0.1:3000`
(modifiable avec `GRAFANA_PORT`) et n'est pas exposé par Traefik.

## Démarrer une démonstration de lenteur

Dans PowerShell, après avoir configuré l'utilisateur Basic Auth de Traefik
comme indiqué dans le README principal, démarrez la pile avec un délai
artificiel de 300 ms avant l'ACK des messages consommés par Facturation :

```powershell
$env:RABBITMQ_ACK_DELAY_MS = "300"
docker compose up --build -d
```

Ouvrez [Grafana](http://127.0.0.1:3000) et connectez-vous avec
`admin` / `admin`. Le port peut être changé, par exemple avec
`$env:GRAFANA_PORT = "3001"` avant le démarrage.

Créez une location avec un `requestId` inédit pour chaque essai :

```powershell
curl.exe --user votre-identifiant `
  -H "Content-Type: application/json" `
  -d '{"customerId":"Sam","offerId":"duo","requestId":"demo-observabilite-001"}' `
  http://127.0.0.1:8080/api/reservations
```

`curl.exe` demande le mot de passe de la passerelle. Une réponse `202` indique
que la demande est en cours; consultez l'identifiant de réservation retourné
pour suivre son état.

## Lire les trois signaux

Dans Grafana, ouvrez **Explore** et sélectionnez la source correspondante.

1. **Métrique — repérer la période lente (Mimir/Prometheus).** Dans le
   navigateur de métriques, recherchez
   `gamehost_messaging_consumer_duration`. La série mesure le traitement des
   messages RabbitMQ jusqu'à leur ACK; observez son histogramme et comparez la
   période de la démonstration avec une période sans délai.
2. **Trace — localiser l'attente (Tempo).** Recherchez les traces du service
   `location`, puis ouvrez une trace de réservation. Suivez les spans
   `rabbitmq.publish` et `rabbitmq.process` entre Location et Facturation;
   le délai artificiel doit apparaître dans le traitement du message.
3. **Journal — expliquer la décision (Loki).** Utilisez la requête :

   ```logql
   {service_name=~".+"} |= "reservation"
   ```

   Les journaux structurés indiquent les décisions telles que
   `reservation.pending`, `reservation.ready` ou `reservation.refused`.
   Comparez le `trace_id` du journal avec l'identifiant de trace dans Tempo
   pour relier décision métier et attente technique.

Les sources Loki, Tempo et Prometheus sont préconfigurées par l'image LGTM.
Le test d'intégration vérifie également la présence de la métrique RabbitMQ,
d'une trace Location et d'un journal de réservation.

## Désactiver le délai et arrêter

Le délai de 300 ms est uniquement destiné à la démonstration. Dans la même
session PowerShell, remettez-le à zéro et recréez Facturation :

```powershell
$env:RABBITMQ_ACK_DELAY_MS = "0"
docker compose up -d --force-recreate facturation
```

Pour arrêter les conteneurs sans supprimer les données persistantes :

```powershell
docker compose down
```

Le test automatisé de reprise, qui vérifie aussi l'ingestion des trois
signaux, s'exécute avec `npm run test:rabbitmq`.
