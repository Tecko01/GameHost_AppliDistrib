# Travailler avec une IA en binôme

L’IA peut accélérer une implémentation ou éclairer une erreur. Votre équipe doit pouvoir expliquer chaque décision et la mettre à l’épreuve.

## Avant de demander du code

Faites une première proposition à deux. Choisissez un comportement observable, une contrainte et un contre-exemple. Si les deux membres du groupe n’attendent pas le même résultat, commencez par résoudre le désaccord.

Exemple pour M01, après avoir dessiné les deux variantes.

> Nous avons deux propositions de découpage. Pose-nous trois questions qui pourraient invalider chacune d’elles lors du pic du vendredi et du correctif du mardi. Laisse-nous répondre avant de suggérer une modification.

## Pour implémenter une petite étape

> Voici notre contrat et un exemple d’appel. Écris un test qui exprime notre attente. Explique les hypothèses que tu as dû faire. Attends notre décision sur ces hypothèses avant de générer l’implémentation.

Relisez chaque modification. Faites tourner le test. Changez une donnée ou un ordre d’arrivée et prédisez le résultat à voix haute. Le partenaire qui n’a pas rédigé la demande explique ensuite le chemin suivi par le programme.

## Pendant un incident

> Voici le symptôme et trois observations anonymisées. Quelles explications restent compatibles avec ces faits ? Quelle observation supplémentaire permettrait de les départager ?

Une explication plausible reste une hypothèse. Consignez ce que vous avez réellement reproduit et ce qui demeure incertain dans le [carnet d’expérience](../projet/EXPERIENCE.md).

Utilisez des données fictives. Écartez les clés, les fichiers de configuration locaux, les jetons et les données personnelles. Avant d’exécuter une commande proposée, identifiez les fichiers ou conteneurs qu’elle vise.
