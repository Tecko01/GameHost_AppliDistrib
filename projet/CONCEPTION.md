# Carnet de conception

Équipe et date à indiquer. Revenez sur cette page lorsque vous disposerez de nouvelles observations.

## M01 · Nos deux versions

Dans chaque dessin, représentez les trois services que vous imaginez. Inscrivez les décisions et les données dans les boîtes, puis indiquez sur les flèches ce qui circule.

### Croquis A

_Insérer ici un dessin ou le lien vers le croquis A._

### Croquis B

_Insérer ici la seconde version. Quelle décision a changé de propriétaire ? Quelles flèches ont changé ?_

### Comparaison

| Situation | Avec A | Avec B |
| --- | --- | --- |
| Deux acheteurs pour la dernière place | | |
| Cent commandes par minute le vendredi | | |
| Une correction prête trois jours avant la promotion | | |

**Découpage retenu et raison principale**

_Expliquer le compromis accepté._

**Hypothèse à vérifier le troisième jour**

_Qu’allons-nous observer ? Quelle mesure remettrait notre choix en cause ?_

## M02 · Parcours de la location

_Dessiner une seule séquence, sur la proposition retenue. Montrer quand Sam reçoit une réponse et ce qu’il sait à ce moment._

Pour chaque échange important, copier et compléter le tableau.

| Élément | Votre choix |
| --- | --- |
| Intention de l’appelant | |
| Destinataire et décision attendue | |
| Méthode HTTP et adresse | |
| Exemple de demande | |
| Exemple de réponse et promesse associée | |
| Exemple de refus et signification | |
| Ce que l’on sait si aucune réponse n’arrive | |

## Retour en fin de TP

_Quelle hypothèse les faits confirment-ils ou contredisent-ils ? Quelle autre mesure serait nécessaire ?_

## Variante de travail retenue · Facturation, Location, Hébergement

La version actuelle suit la variante A : **Location** décide de l’allocation
commerciale de la capacité; **Hébergement** décide si la salle technique est
prête et confirme son arrêt.

| Service | Décisions | Données possédées |
| --- | --- | --- |
| **Facturation** | Solde suffisant, débit et remboursement idempotents | Comptes, soldes et journal financier |
| **Location** | Offre/prix accepté, réservation, capacité commerciale et historique | Offres, capacité, locations, instantané du prix et historique |
| **Hébergement** | Préparation effective d’une salle et confirmation de son arrêt | Identifiant de salle, état technique et progression Relais en mémoire |

Le composant de jeu réutilise `duo/jeu.mjs`. Il est hébergé par le service
Hébergement et n’ajoute pas de quatrième service.

### Échanges principaux

1. Le client envoie `POST /reservations` à Location avec `customerId`,
   `offerId` et `requestId`.
2. Location vérifie de manière atomique la capacité, crée la réservation et
   fige le prix de l’offre.
3. Location demande le débit à Facturation avec `POST /charges`.
4. Après confirmation du débit, Location demande à Hébergement de créer la
   salle avec `POST /rooms/{reservationId}`.
5. Location annonce `ready` et le lien du jeu uniquement après confirmation
   d’Hébergement. Elle conserve l’historique via
   `GET /customers/{customerId}/reservations`.
6. La fermeture passe par Location, qui demande `DELETE /rooms/{reservationId}`
   et ne libère la capacité qu’après la confirmation d’arrêt.

Si Facturation ou Hébergement est temporairement indisponible, la réservation
reste en attente et retient la capacité. Elle est réessayée avec les mêmes
identifiants idempotents. Conformément à la consigne validée, aucune expiration
automatique ne libère la réservation en attente.

### Contrats REST de la première itération

```http
POST /reservations
Content-Type: application/json

{"customerId":"Sam","offerId":"duo","requestId":"essai-1"}
```

`201` signifie que la salle est prête; `202` indique une attente ou une
préparation; `402` indique un solde insuffisant; `409` signale une capacité
occupée ou la réutilisation d’une clé pour une autre offre. Une demande répétée
avec le même `customerId` et `requestId` retrouve la même location. Le client
ne fournit jamais le prix.

Facturation reçoit le montant calculé par Location :

```json
{
  "operationId": "reservation-id-charge",
  "reservationId": "reservation-id",
  "customerId": "Sam",
  "amount": 300
}
```

`GET /reservations/{reservationId}` retourne l’état d’une location.
`POST /reservations/{reservationId}/close` demande sa fermeture.
Facturation expose `GET /accounts/{customerId}`, `POST /charges` et
`POST /refunds`. Hébergement expose `POST /rooms/{roomId}`,
`GET /rooms/{roomId}`, `DELETE /rooms/{roomId}` et les routes de jeu
`/rooms/{roomId}/...`. Les erreurs suivent
`{"error":{"code":"...","message":"..."}}`.

L’historique est conservé dans Location pour rester à exactement trois
services. Cela signifie que les lectures peuvent concurrencer les créations;
l’objectif du vendredi reste à mesurer.

### Limites connues de cette version

Compose lance une instance de chaque service, avec une base SQLite propre à
Facturation et à Location. `BEGIN IMMEDIATE` protège la dernière capacité dans
l’instance Location testée. Une réplication multi-instance de Location
nécessitera un stockage partagé avec arbitrage transactionnel. Hébergement
conserve la progression du jeu en mémoire; un redémarrage peut interrompre une
partie. Les appels métier utilisent HTTP pour cette première itération; la
migration vers RabbitMQ et les tests de reprise du broker restent à faire.
