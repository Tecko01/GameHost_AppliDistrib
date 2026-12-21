# ADR-001 · Hébergement arbitre la capacité

- **Statut :** Accepté
- **Date :** 2026-12-18

## Contexte

La plateforme est composée exactement de trois services métier : Facturation,
Location et Hébergement. La règle R5 exige qu’une même capacité ne soit pas
attribuée à deux groupes. R4 exige le remboursement si la salle ne peut
définitivement pas être fournie; une panne temporaire ne suffit pas à conclure
à cet échec. La consigne retenue est de conserver une demande en attente sans
expiration automatique lorsqu’un service est temporairement indisponible.

Deux découpages ont été comparés dans
[`../variantes-architecture.svg`](../variantes-architecture.svg). La décision
est la variante B : Hébergement possède l’inventaire et arbitre l’allocation.
Le débit précède la demande d’allocation.

## Décision

- **Facturation** possède les comptes, soldes et écritures financières; elle
  décide si le débit est accepté et applique un remboursement idempotent.
- **Location** possède les offres, le prix figé, les demandes, leur état et
  l’historique. Elle orchestre le parcours, mais ne tient pas le décompte de
  capacité comme source de vérité.
- **Hébergement** possède la capacité disponible et les allocations. Il
  arbitre atomiquement la dernière unité et gère le cycle de vie de la salle.

Pour une réservation, Location crée d’abord un identifiant idempotent et fige
le prix. Elle demande ensuite le débit à Facturation. Après confirmation, elle
demande l’allocation à Hébergement avec l’identifiant de réservation. Une
allocation refusée car la capacité est occupée entraîne un remboursement.
Une erreur définitive de fourniture entraîne un remboursement puis, si une
allocation technique a été créée, sa libération après confirmation d’arrêt.
Un timeout ou une indisponibilité temporaire conserve l’état en attente et
déclenche une reprise avec les mêmes identifiants.

À la fermeture, Location demande l’arrêt à Hébergement. Hébergement libère sa
capacité uniquement après l’arrêt effectif. La location reste facturée et son
historique est conservé.

## Conséquences

- Une seule base Hébergement arbitre l’allocation dans l’instance active, ce
  qui empêche deux allocations concurrentes dans ce déploiement.
- Location doit coordonner Facturation et Hébergement; débit, allocation,
  remboursement et libération forment une saga avec opérations idempotentes.
- Si Facturation est indisponible, la demande attend avant tout débit. Si
  Hébergement est indisponible après le débit, elle reste en attente sans
  expirer; le débit n’est pas répété à la reprise.
- Un refus de capacité après débit peut produire un débit puis un remboursement.
  Le solde final et l’unicité de la réservation priment sur l’absence de mouvement
  transitoire dans le journal.
- SQLite et une instance Hébergement suffisent à la démonstration. La
  réplication horizontale exigera un stockage partagé avec transactions
  atomiques; plusieurs bases locales ne garantiraient pas l’exclusion mutuelle.
- Le prototype utilise RabbitMQ pour les commandes, les événements et les
  compensations du parcours de réservation. Le mode HTTP est conservé comme
  option de comparaison (`RABBITMQ_ENABLED=false`). Les scénarios de coupure et
  de reprise du broker restent à éprouver.

## Options écartées

La variante A faisait décider Location de la capacité. Elle réduit les échanges,
mais ne correspond pas au choix d’attribuer l’inventaire et l’allocation au
service Hébergement.
