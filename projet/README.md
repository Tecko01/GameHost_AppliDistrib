# Le projet de votre équipe

Gardez ce dossier dans le même dépôt que le reste du TP. Discutez du découpage avant de créer les répertoires de vos services. Choisissez leurs noms à partir des responsabilités que vous leur confiez.

## Prototype actuel

Le prototype à trois services se trouve dans
`services/` : `facturation/`, `location/` et `hebergement/`. Il réutilise le
jeu `duo/jeu.mjs`; le monolithe de démonstration reste intact. Depuis la racine
du dépôt, `docker compose up --build` démarre les services. Consultez
`ETAT-DU-PROJET.md` pour le bilan réalisé et les prochaines étapes,
`CONCEPTION.md` pour les contrats et limites actuels, puis les README de chaque
service pour leurs routes.

Les tests de ces services, sans Docker, s’exécutent depuis la racine avec
`npm run test:services`. Facturation possède les comptes et opérations
financières; Location possède les offres, les réservations et l’historique;
Hébergement possède et arbitre la capacité ainsi que les allocations de salles.
Location débite avant de demander une allocation et compense un refus définitif
par un remboursement. La décision est consignée dans
`decisions/ADR-001-capacite-hebergement.md`. La version actuelle utilise des
messages RabbitMQ pour le parcours de réservation; `RABBITMQ_ENABLED=false`
permet de sélectionner l’ancien parcours HTTP.

- En M01 et M02, complétez le [carnet de conception](CONCEPTION.md). Un croquis photographié est suffisant s’il reste lisible par l’autre membre du groupe.
- En M03, ajoutez ici les sources et la configuration pour exécuter votre projet sur un deuxième poste. Le monolithe fourni reste disponible avec le profil Compose `demo`.
- En M04, montrez un échange réel entre vos programmes.
- En M05, démontrez une location, une partie à deux et un arrêt. [Le fournisseur de salles](../docs/FOURNISSEUR.md) est disponible si vous souhaitez l’utiliser.
- Pour éprouver la reprise et les compensations RabbitMQ, lancez `npm run test:rabbitmq`; le test arrête le broker, redémarre Location et vérifie le résultat après la reprise.
- Consultez aussi le laboratoire [RabbitMQ](../docs/RABBITMQ.md) pour les exercices de messages et de broker du TP.
- Au fil des incidents, gardez une trace des expériences qui vous ont fait changer d’avis.

## À remplir pour votre partenaire

| Question | Réponse de l’équipe |
| --- | --- |
| Quels outils et versions faut-il sur le poste ? | |
| Dans quel dossier ouvrir le terminal ? | |
| Quelle commande lance le projet ? | |
| À quelle adresse le joueur commence-t-il ? | |
| Comment savoir que le démarrage a réussi ? | |
| Comment fermer une salle et arrêter le projet ? | |
| Quelles données restent après un redémarrage ? | |

Faites relire et essayer ces instructions par la personne qui n’a pas écrit le dernier changement.
