# RabbitMQ · De la demande à la confirmation

**Fin du jour 1.** Votre première location fonctionne. Imaginez que le programme chargé de traiter une demande s’arrête pendant dix secondes. Qui conserve le travail à faire ? Essayez d’abord avec une salutation. Le monolithe de départ continue de fonctionner indépendamment de ce laboratoire.

## Faire voyager un premier message

À la racine du dépôt, avec Node.js 24 et Docker Desktop en mode Linux, lancez le broker. Il fonctionne dans un conteneur séparé.

```sh
node outils/broker.mjs demarrer
node outils/broker.mjs envoyer "Bonjour au binôme"
```

Ouvrez [la console RabbitMQ](http://127.0.0.1:15672). L’utilisateur est `tp`. La valeur de `RABBIT_PASSWORD` est dans le fichier local `.local/gamehosttp-rabbitmq.env`. Gardez cette valeur sur votre poste. Dans **Queues and Streams**, ouvrez `atelier.salutations` et attendez la mise à jour des compteurs. Le consommateur n’a pas encore démarré. Où se trouve le message ?

| Terme | Ce qui se passe dans l’expérience |
| --- | --- |
| Producteur | Le programme publie une salutation et attend la confirmation du broker. |
| Échange ou *exchange* | RabbitMQ utilise une clé de routage et les liaisons pour choisir les files destinataires. L’exemple utilise l’échange par défaut avec le nom de la file. |
| File ou *queue* | Elle conserve les messages en attente. Le compteur *Ready* indique combien peuvent être livrés. |
| Consommateur | Il reçoit un message. Tant que le traitement n’est pas acquitté, le message est en cours de livraison, ou *Unacked*. |

Une **confirmation de publication** concerne le trajet du producteur au broker. L’**acquittement du consommateur**, ou ACK, permet au broker de retirer une livraison traitée. Aucune de ces confirmations ne dit à elle seule si une location est acceptée.

## Reproduire une livraison en double

```sh
node outils/broker.mjs interrompre
node outils/broker.mjs pause
node outils/broker.mjs reprendre
node outils/broker.mjs recevoir
node outils/broker.mjs recevoir
```

La première commande lit le message et ferme le canal sans ACK. Les deux suivantes arrêtent et redémarrent le broker avec ses données. Comparez les identifiants affichés à l’envoi puis à la réception. Le premier `recevoir` doit retrouver le même message et l’acquitter. Le dernier doit signaler une file vide si vous n’avez envoyé qu’une salutation.

Lisez [l’exemple exécutable](../infrastructure/rabbitmq/exemple.mjs). La file est durable et le message persistant. Le programme utilise une lecture ponctuelle pour avancer pas à pas. Dans votre application, un consommateur abonné à une file peut attendre les messages en continu.

## Jour 2 · Appliquer ce principe à votre saga

Reprenez la séquence de M02. Pour chaque changement d’état, posez-vous trois questions. Qui demande l’action ? Qui peut confirmer son résultat ? Que restera-t-il après un redémarrage ?

Une **commande** demande une action à un responsable. Un **événement** décrit une décision déjà prise. Les deux circulent par RabbitMQ dans ce TP. Le navigateur conserve son API HTTP et les consultations peuvent rester synchrones. Choisissez les frontières de vos services et la manière dont la saga progresse. Incluez le chemin de compensation. Le broker est un outil d’infrastructure.

Complétez ce tableau pour une étape que vous avez choisie.

| Élément du contrat | Décision du groupe |
| --- | --- |
| Nom du message et sens métier | |
| Producteur, destinataire, file ou liaison | |
| Identité du message et référence de la saga | |
| Données minimales et exemple JSON | |
| Fait durable avant publication et avant ACK | |
| Comportement attendu en cas de deuxième livraison | |
| Réponse à un refus définitif ou à un résultat inconnu | |

Pour INC-001, commencez par faire circuler la demande et le résultat. Pour INC-002, rejouez une livraison. Pour INC-007, arrêtez un participant entre son écriture et la publication du résultat. Discutez ce que votre groupe doit conserver pour reprendre sans inventer une décision.

## Raccorder votre application

Sur le poste, utilisez `127.0.0.1:5672` pour AMQP. Depuis les conteneurs de l’équipe, le broker est joignable par le nom `rabbitmq` sur le port `5672` du réseau `gamehosttp_messages`. La console utilise le port 15672. Ces deux ports ont des usages différents.

Dans votre propre fichier `projet/compose.yaml`, vous pouvez déclarer le réseau existant au niveau racine.

```yaml
networks:
  messages:
    external: true
    name: gamehosttp_messages
```

Pour chacun des programmes concernés, ajoutez le réseau `messages` à ses réseaux et fournissez le mot de passe via `env_file`. Exemple de fragment à placer **sous le programme de votre choix** si vous utilisez aussi le réseau Compose par défaut.

```yaml
networks: [default, messages]
env_file:
  - ../.local/gamehosttp-rabbitmq.env
```

Votre programme lit `RABBIT_PASSWORD` et utilise le compte `tp` avec son client AMQP. Chaque binôme travaille sur une pile locale isolée. Ne transmettez jamais le mot de passe au navigateur ou à une IA.

## Jour 3 · Interrompre la messagerie et prouver la reprise

Avant, pendant et après l’incident, comparez une création et une consultation. Exécutez `node outils/broker.mjs pause` pendant 30 secondes sur votre pile uniquement, puis `node outils/broker.mjs reprendre`. Comptez les commandes, les débits, les remboursements et les salles. Votre client peut-il retrouver une demande précédemment acceptée ? Quel résultat prouve que les consommateurs ont redémarré ?

En fin de séance, arrêtez d’abord les applications du groupe, puis lancez `node outils/broker.mjs arreter`. Le volume est conservé. Pour le retrouver, conservez aussi le fichier de configuration local et relancez `demarrer`.

Documentation RabbitMQ sur les [confirmations et accusés de traitement](https://www.rabbitmq.com/docs/confirms), les [garanties de livraison](https://www.rabbitmq.com/docs/reliability) et les [files de travail](https://www.rabbitmq.com/tutorials/tutorial-two-javascript).
