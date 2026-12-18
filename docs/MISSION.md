# M01 · Que doit préserver GameHost ?

Sam et Lou veulent jouer à Relais. Sam veut savoir combien coûte la partie, si la salle est prête, comment la rejoindre et ce qui reste sur son compte après la fermeture. Pour commencer, racontez l’histoire sans donner de nom à un service.

## Deux problèmes à résoudre

**Le pic du vendredi.** Les mesures fictives de la direction portent sur cent consultations de l’historique. Une consultation rapide a répondu en moins d’une seconde.

| Situation | Nouvelles commandes par minute | Consultations rapides sur 100 |
| --- | ---: | ---: |
| Soirée habituelle | 10 | 99 |
| Pic du vendredi | 100 | 42 |
| Objectif au même pic | 100 | Au moins 95 |

Que faudrait-il observer pour savoir pourquoi les consultations ralentissent ? Quelle partie devrait pouvoir absorber davantage de charge ? Ces chiffres décrivent le cas d’étude. Le monolithe fourni sert à découvrir le produit. Il ne reproduit pas artificiellement ces temps de réponse.

**Le correctif du mardi.** L’équipe A a fini une correction de facturation. L’équipe B prépare une promotion pour vendredi. Aujourd’hui, elles doivent déployer le même programme et valider sa base commune. A doit pouvoir livrer puis, si nécessaire, annuler sa correction sans attendre B. Les achats déjà conclus gardent leur prix.

## Les règles métier

| Repère | Engagement envers les joueurs |
| --- | --- |
| R1 | Une commande acceptée à 300 crédits reste à 300 même si le tarif change. |
| R2 | Avec 250 crédits pour un prix de 300, le joueur conserve ses crédits et aucune salle ne démarre. |
| R3 | Trois envois pour le même achat donnent un seul débit. Un autre achat volontaire reste possible. |
| R4 | Si la salle ne peut définitivement pas être fournie, le joueur retrouve ses crédits. Une partie utilisée puis fermée reste facturée. |
| R5 | Avec une seule place disponible et deux acheteurs simultanés, un seul obtient la place. Une commande donne au plus une salle. |
| R6 | Une salle annoncée prête doit être joignable à l’adresse proposée. |
| R7 | Le joueur retrouve sa demande après avoir quitté la page. Les anciennes commandes restent consultables lorsque les nouvelles locations sont indisponibles. |
| R8 | La capacité redevient disponible une seule fois après l’arrêt effectif. La location reste dans l’historique. |

L’offre Duo mobilise **une unité de capacité pour deux joueurs**. Le nombre de joueurs connectés est une autre information.

## Les deux dessins de l’atelier

Commencez au brouillon par la liste des décisions à prendre. Imaginez maintenant que Sam et Lou commandent chacun une salle au même instant alors qu’il n’en reste qu’une. Qui peut promettre cette place ?

- **Croquis A.** Dessinez trois boîtes. Dans chacune, écrivez les décisions qui lui appartiennent et les données dont elle a besoin. Légendez les échanges entre les boîtes.
- **Croquis B.** Reprenez exactement le même exercice en déplaçant au moins une décision. Montrez ce que ce déplacement change pour les informations et les échanges.

Comparez A et B pour la dernière place, le pic du vendredi et le correctif du mardi. Retenez un découpage et gardez une hypothèse à vérifier le troisième jour. Vous pouvez utiliser le [carnet de conception](../projet/CONCEPTION.md).

**Arrêtez-vous là pour M01.** La séquence sera dessinée en M02 pour la seule variante retenue. Le jeu, le moteur Docker et les outils d’infrastructure ne comptent pas parmi les trois services métier.
