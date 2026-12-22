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

## Variante retenue · Facturation, Location, Hébergement

L’ADR [ADR-001](decisions/ADR-001-capacite-hebergement.md) retient la
variante B : **Hébergement** possède et arbitre la capacité; **Location**
débite d’abord, puis demande l’allocation. Le composant Relais réutilise
`duo/jeu.mjs` et est hébergé par Hébergement; il n’ajoute pas de quatrième
service.

| Service | Décisions | Données possédées |
| --- | --- | --- |
| **Facturation** | Solde suffisant, débit et remboursement idempotents | Comptes, soldes et journal financier |
| **Location** | Offre/prix accepté, création et suivi des réservations | Offres, locations, instantané du prix et historique |
| **Hébergement** | Allocation atomique de capacité, disponibilité, état prêt et arrêt effectif | Capacité, allocations, identifiants et états des salles |

### Échanges principaux

1. Le client envoie `POST /reservations` à Location avec `customerId`,
   `offerId` et `requestId`. Location crée l’identifiant de réservation et fige
   le prix; elle ne décide pas de la capacité.
2. Location demande le débit à Facturation avec `POST /charges`. Solde
   insuffisant : aucun appel d’allocation n’est envoyé.
3. Après confirmation du débit, Location demande l’allocation à Hébergement
   avec `POST /rooms/{reservationId}`. Hébergement arbitre la capacité dans une
   transaction atomique.
4. Si l’allocation est acceptée, Hébergement fournit l’état de préparation;
   Location n’annonce `ready` et le lien qu’après confirmation de disponibilité.
5. Si la capacité est occupée ou si la fourniture échoue définitivement,
   Location demande un remboursement idempotent. Si une allocation existe,
   Location attend aussi sa libération confirmée avant de terminer l’échec.
6. La fermeture passe par Location, qui demande
   `DELETE /rooms/{reservationId}`. Hébergement arrête la salle, puis libère la
   capacité; la location reste facturée et dans l’historique.
7. Location sert `GET /customers/{customerId}/reservations`.

Si un service est temporairement indisponible, Location conserve l’état de la
saga et réessaie sans expiration automatique. Un débit déjà confirmé n’est pas
répété; une demande d’allocation possède le même identifiant lors des reprises.

### Contrats REST de la première itération

```http
POST /reservations
Content-Type: application/json

{"customerId":"Sam","offerId":"duo","requestId":"essai-1"}
```

`201` signifie que la salle est prête; `202` indique une attente ou une
préparation; `402` indique un solde insuffisant; `409` indique une capacité
occupée après compensation ou la réutilisation d’une clé pour une autre offre;
`502` indique un échec définitif d’Hébergement compensé par un remboursement.
Une demande répétée avec le même `customerId` et `requestId` retrouve la même
location. Le client ne fournit jamais le prix.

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
`/rooms/{roomId}/...`. `409 capacity_unavailable` signifie que l’allocation
atomique a échoué; `422 provisioning_failed` désigne un échec définitif de
fourniture. Une indisponibilité ou un timeout ne vaut pas échec définitif. Les
erreurs suivent
`{"error":{"code":"...","message":"..."}}`.

L’historique est conservé dans Location pour rester à exactement trois
services. Cela signifie que les lectures peuvent concurrencer les créations;
l’objectif du vendredi reste à mesurer.

### Limites connues de cette version

Compose lance une instance de chaque service, avec une base SQLite propre à
Facturation, Location et Hébergement. `BEGIN IMMEDIATE` dans Hébergement protège
la dernière capacité dans l’instance testée. Une réplication multi-instance
d’Hébergement nécessitera un stockage partagé avec arbitrage transactionnel.
Les allocations sont persistées, mais la progression du jeu reste en mémoire.
Le parcours de réservation utilise désormais les commandes et événements
RabbitMQ décrits dans [l’état du projet](ETAT-DU-PROJET.md). Le mode HTTP reste
disponible avec `RABBITMQ_ENABLED=false`. Les coupures et reprises du broker
restent à tester explicitement.
