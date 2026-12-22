# État d’avancement du projet

**Mise à jour :** ajout de la passerelle Traefik<br>
**Branche partagée :** `dev-architecture`

Ce document résume le prototype réellement présent dans le dépôt. Il distingue
les éléments implémentés des étapes du TP qui restent à mener. La décision
d’architecture détaillée est consignée dans
[ADR-001](decisions/ADR-001-capacite-hebergement.md); les contrats et le parcours
se trouvent également dans le [carnet de conception](CONCEPTION.md).

## Résumé

Le monolithe fourni est conservé. Un prototype distinct le complète avec
exactement trois services métier : **Facturation**, **Location** et
**Hébergement**. Il utilise la variante B : Hébergement possède l’inventaire et
attribue la capacité; Location débite avant de demander une allocation. Les
services s’exécutent sous Docker Compose, communiquent en HTTP et utilisent
RabbitMQ pour les commandes et événements de la saga. Traefik centralise l’accès
public local aux routes de Location et d’Hébergement.

Le prototype couvre le parcours d’achat, la préparation et la fermeture d’une
salle, l’historique, les remboursements compensatoires et le conflit de deux
acheteurs pour la dernière place, ainsi que la reprise d’une commande après une
coupure RabbitMQ. Les objectifs de performance du vendredi restent à mesurer.

## Architecture réalisée

| Service | Responsabilités et décisions | Données possédées |
| --- | --- | --- |
| **Facturation** | Vérifie le solde; accepte ou refuse un débit; rembourse un débit confirmé de manière idempotente. | Comptes, soldes et journal des opérations. |
| **Location** | Valide l’offre, fige le prix, crée et suit la réservation, orchestre les appels et conserve l’historique. | Offres, réservations, prix enregistré et historique. |
| **Hébergement** | Arbitre atomiquement la capacité, prépare et arrête les salles. | Capacité configurée, allocations et états des salles. |

Le jeu Relais réutilise `duo/jeu.mjs` dans Hébergement; il ne constitue pas un
quatrième service métier. Chaque service possède sa base SQLite et son volume
Compose. La capacité n’est pas comptabilisée dans Location.

### Déroulement d’une réservation

1. Le client appelle `POST /reservations` sur Location avec `customerId`,
   `offerId` et `requestId`. Location crée un identifiant de réservation et
   enregistre le prix de l’offre.
2. Location demande le débit à Facturation avec un identifiant d’opération
   stable. Un solde insuffisant arrête le parcours avant toute allocation.
3. Après confirmation du débit, Location demande à Hébergement une salle liée
   à l’identifiant de réservation.
4. Hébergement vérifie et réserve la capacité dans une transaction SQLite
   `BEGIN IMMEDIATE`. Un seul acheteur peut obtenir la dernière unité.
5. Si l’allocation est acceptée, Location expose l’état de préparation, puis
   `ready` et le lien du jeu quand la salle répond.
6. Si la capacité est pleine ou si Hébergement déclare un échec définitif,
   Location demande un remboursement idempotent. En cas d’échec définitif de
   fourniture, elle attend aussi la confirmation de libération d’une éventuelle
   allocation.
7. Une panne temporaire laisse la réservation en attente et déclenche des
   tentatives de reprise avec les mêmes identifiants. Il n’y a pas d’expiration
   automatique. À la fermeture, Location ne termine la location qu’après la
   confirmation d’arrêt d’Hébergement; la location reste facturée et son
   historique est conservé.

## Contrats HTTP implémentés

| Service | Routes principales | Éléments de comportement |
| --- | --- | --- |
| Facturation | `GET /health`, `GET /accounts/{customerId}`, `POST /charges`, `POST /refunds` | Débits et remboursements idempotents; montant fourni par Location. |
| Location | `GET /health`, `GET /offers`, `POST /reservations`, `GET /reservations/{id}`, `POST /reservations/{id}/close`, `GET /customers/{id}/reservations` | Réponses `201`, `202`, `402`, `409` ou `502` selon le résultat; pagination de l’historique. |
| Hébergement | `GET /health`, `POST /rooms/{id}`, `GET /rooms/{id}`, `DELETE /rooms/{id}`, routes du jeu sous `/rooms/{id}/...` | `409 capacity_unavailable` si pleine; `422 provisioning_failed` pour un échec définitif; suppression idempotente. |

Les erreurs interservices utilisent le format
`{"error":{"code":"...","message":"..."}}`. Un timeout ou une indisponibilité
n’est pas traité comme un échec définitif.

## Passerelle publique

Traefik écoute uniquement sur `127.0.0.1:8080` par défaut. `/api/*` est
acheminé vers Location avec retrait du préfixe; `/rooms/*` est acheminé vers
Hébergement. Les deux routes exigent Basic Auth, retirent l’en-tête
d’autorisation avant transfert, et limitent le trafic par IP : API 5
requêtes/s (burst 20), jeu 20 requêtes/s (burst 40). Facturation n’est pas
connectée au réseau de la passerelle; les ports des services métier et AMQP ne
sont pas publiés. Le hash bcrypt de l’utilisateur local est conservé dans
`.local/traefik-users`, ignoré par Git. Voir le
[guide Traefik](gateway/README.md) pour le créer et démarrer la pile.

## Échanges RabbitMQ

Le parcours asynchrone utilise l’échange topic durable `gamehost.saga`. Les
commandes `billing.charge` et `billing.refund` sont traitées par Facturation;
Hébergement traite `hosting.allocate`. Les réponses sont les événements
`billing.charged`, `billing.charge_declined`, `billing.refunded`,
`hosting.allocated`, `hosting.capacity_refused` et
`hosting.provisioning_failed`. Les messages sont persistants, publiés avec
confirmation du broker et consommés via des files durables. Les files de
Facturation et d’Hébergement utilisent les opérations idempotentes existantes.
Le parcours HTTP est sélectionnable avec `RABBITMQ_ENABLED=false`.

## Règles métier couvertes

Les repères ci-dessous viennent de [la mission du TP](../docs/MISSION.md).

| Règle | État du prototype |
| --- | --- |
| **R1 — prix accepté conservé** | Le prix est copié dans la réservation et reste celui de l’achat dans l’historique. Le changement de tarif n’est pas encore configurable ni testé par un scénario dédié. |
| **R2 — solde insuffisant** | Un joueur avec moins de 300 crédits est refusé sans débit ni allocation; couvert par un test. |
| **R3 — répétition d’un achat** | Les clés de demande et opérations financières sont idempotentes; répéter la même demande n’effectue pas un second débit. Une nouvelle clé `requestId` sert à initier un nouvel achat. |
| **R4 — échec de fourniture** | Une capacité pleine ou un échec définitif entraîne un remboursement. Une location fermée après utilisation reste facturée. |
| **R5 — dernière place simultanée** | Testé par deux demandes concurrentes : une seule allocation est accordée et l’autre demande est compensée. |
| **R6 — salle joignable lorsqu’annoncée prête** | Location n’annonce `ready` qu’après confirmation d’Hébergement; le test vérifie l’endpoint de santé du jeu. |
| **R7 — historique consultable** | Location conserve les réservations et expose l’historique, y compris les états non terminés. Le test RabbitMQ vérifie la persistance d’une commande en attente puis sa reprise après redémarrage du broker et de Location. |
| **R8 — capacité libérée après arrêt** | Hébergement libère l’allocation à l’arrêt confirmé; l’historique demeure. Le test vérifie qu’une salle peut ensuite être réallouée. |

## Docker et exécution

Depuis la racine du dépôt :

```sh
docker compose up --build
```

Adresses locales par défaut :

- Passerelle API/jeu : `http://127.0.0.1:8080`
- Administration RabbitMQ : `http://127.0.0.1:15672`

Compose crée un réseau privé, un volume de données par service et des
healthchecks. Le monolithe de démonstration demeure disponible avec
`docker compose --profile demo up --build`. Les volumes sont persistants : un
redémarrage ne réinitialise pas automatiquement les soldes ni l’historique.

## Vérifications effectuées

Commandes exécutées et réussies :

```sh
npm run test:services
npm run test:rabbitmq
npm test
npm run test:docker
docker compose config --quiet
```

Le test RabbitMQ démarre une pile Compose isolée, coupe le broker après la
création d’une commande en attente, redémarre Location pendant la coupure, puis
relance RabbitMQ. Il vérifie que la réservation aboutit sans double débit, que
le solde insuffisant est refusé et que le refus de capacité déclenche un
remboursement. Il vérifie aussi l’authentification et les routes de la
passerelle, puis confirme qu’elle renvoie `429` lorsque les limites API et jeu
sont dépassées. Le test nettoie sa pile à la fin.

## Limites actuelles et prochaines étapes

- **RabbitMQ :** la reprise après arrêt du broker avec commande en attente est
  testée. Une coupure au milieu d’un traitement non acquitté et des pannes
  prolongées restent à éprouver; l’ancien parcours HTTP reste sélectionnable
  avec `RABBITMQ_ENABLED=false`.
- **Performance :** aucun test de charge n’a encore vérifié le scénario du
  vendredi de la mission (100 commandes/minute et au moins 95 consultations
  rapides sur 100).
- **Atelier M01/M02 :** les espaces pour les croquis, la comparaison A/B et la
  séquence de l’équipe sont encore à compléter dans le
  [carnet de conception](CONCEPTION.md).
- **Deuxième poste :** le tableau de prise en main du
  [README du projet](README.md) reste à remplir et à faire essayer par un
  partenaire.
- **État du jeu :** les allocations Hébergement sont persistées et restaurées,
  mais la progression d’une partie reste en mémoire et repart à zéro si
  Hébergement redémarre.
- **Scalabilité :** la pile utilise une instance de chaque service. Pour
  répliquer Hébergement, il faudra un stockage partagé fournissant un arbitrage
  transactionnel; plusieurs bases SQLite locales ne suffiraient pas.
- **Fournisseur de salles externe :** le jeu est actuellement servi directement
  par Hébergement; l’orchestration du fournisseur Docker optionnel du TP n’est
  pas intégrée à ce parcours.
