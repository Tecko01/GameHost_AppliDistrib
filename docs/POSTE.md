# Préparer les deux postes

## Ce qui est nécessaire à chaque étape

| Activité | Prérequis |
| --- | --- |
| Jouer au monolithe | Un navigateur et Docker avec Compose, **ou** Node.js 24 seul. |
| Concevoir en M01 et M02 | La mission et de quoi dessiner. |
| Développer en équipe | Git, un éditeur, Docker en mode Linux et Compose. Votre équipe choisit les langages. |
| Utiliser l’agent fourni en M05 | Docker Desktop, Node.js 24 sur le poste et un terminal. |
| Lancer le [laboratoire RabbitMQ](RABBITMQ.md) à la fin de M05 | Node.js 24, Docker Compose, ports locaux 5672 et 15672 libres. Prévoir le téléchargement initial de RabbitMQ et du client AMQP. |

Le premier build nécessite l’accès à l’image `node:24-alpine`. Le jeu et la démo fonctionnent sans téléchargement de bibliothèques npm.

## Diagnostic facultatif

Depuis la racine, avec Node.js 24, lancez `node outils/verifier.mjs`. Ce programme lit les versions, vérifie le moteur Linux, la configuration Compose et les ports. Il ne modifie pas le poste. Lancez-le avant la démo. Si elle est déjà en marche, il est normal que le port 3200 soit occupé.

Sans Node.js installé sur le poste, vérifiez directement les prérequis Docker.

```sh
docker version
docker compose version
docker compose config --quiet
```

## Situations courantes

**Le terminal ne trouve pas le fichier Compose.** Placez-vous dans le dossier cloné qui contient `README.md`, `compose.yaml` et `monolithe/`.

**Le port 3200 est déjà pris.** Fermez l’ancienne démo ou choisissez un autre port. Exemple sous PowerShell pour utiliser [le port 3290](http://127.0.0.1:3290) avec Compose.

```powershell
$env:GAMEHOST_PORT = "3290"
docker compose up --build
```

Pour une démo Node.js sans Docker, utilisez la variable `PORT`. Pour l’agent, la variable dédiée est `PORT_AGENT`.

**Un joueur a fermé son onglet.** Une place en jeu se libère après 30 secondes sans activité. Le bouton **Quitter** la libère immédiatement. Le propriétaire doit toujours fermer la location depuis GameHost.

**Il ne reste plus assez de crédits.** Une fois les salles fermées, cliquez sur **Nouvelle démo**. Sam et Lou retrouvent chacun 1 000 crédits. Alex en retrouve 250.

**Le monolithe démarre mais les données semblent différentes.** Node utilise `.local/monolithe/` sur le poste et Compose utilise un volume Docker. Sélectionnez également le même profil. Les profils fictifs sont accessibles à tout utilisateur du poste.

## Contrôler le kit

Ces commandes vérifient les ressources fournies à l’équipe. Vous devrez choisir vos propres vérifications pour votre nouvelle plateforme.

| Commande depuis la racine | Expérience |
| --- | --- |
| `node --test tests/monolithe.test.mjs` | Jouer les cinq manches, envoyer plusieurs demandes, observer la dernière place et redémarrer le programme. |
| `node tests/docker.mjs` | Démarrer le monolithe dans un conteneur, le recréer et tester une salle Docker indépendante. |
| `node tests/docker.mjs --desktop` | Ajouter un appel depuis un conteneur Docker Desktop vers l’agent. |

Ces tests utilisent leurs propres données temporaires. Les tests Docker créent un projet distinct et lancent une instance limitée au poste. Ils retirent leurs propres conteneurs et volumes à la fin.

Pour vérifier aussi l’affichage et les interactions dans deux fenêtres, installez facultativement Playwright sur un poste équipé de Chrome puis lancez le test d’interface. Les captures restent sous `.tmp/`.

```sh
npm install --no-save --package-lock=false playwright@1.62.1
node tests/navigateur.cjs
```

[Retour au démarrage](../README.md)
