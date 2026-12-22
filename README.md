# GameHost · Votre point de départ

**INFAL 112 · Développement d’applications distribuées**

GameHost loue des salles privées de jeu. Aujourd’hui, un seul programme fait tout. Vendredi soir, les commandes ralentissent l’historique. Mardi, un correctif de facturation doit attendre la prochaine promotion pour être livré. Votre équipe dispose de trois jours pour imaginer, construire et éprouver une autre architecture.

**Commencez par jouer.** Ouvrez la démo, suivez le parcours de Sam et observez ce que la plateforme promet aux joueurs. Gardez le code fermé pendant ce premier essai.

## Récupérer GameHost avec Git

Pour découvrir le jeu sur votre poste, clonez le dépôt public une seule fois.

```sh
git clone https://github.com/LargeGaultier/infal112-gamehost-starter.git
cd infal112-gamehost-starter
```

Si vous avez déjà cette copie du dépôt public, lancez `git pull --ff-only` depuis son dossier pour récupérer les nouveautés.

**Pour développer en équipe**, une seule personne utilise [Use this template](https://github.com/LargeGaultier/infal112-gamehost-starter/generate) pour créer un dépôt de groupe et invite ses partenaires. Chacun clone alors l’adresse du **dépôt de l’équipe**. Dans cette copie, `git push` partage votre travail et `git pull --ff-only` récupère les changements de vos partenaires. Les évolutions du modèle original restent indépendantes.

## Lancer le monolithe de démonstration

Dans le dossier cloné, avec Docker Desktop démarré en mode Linux et Docker Compose installé, exécutez la commande suivante.

```sh
docker compose --profile demo up --build monolithe
```

Ouvrez **[GameHost sur le port 3200](http://127.0.0.1:3200)**. Au premier lancement, Docker télécharge l’image de base. La démo fonctionne dans **un seul conteneur**. Le jeu y est déjà intégré. Vous pouvez laisser de côté l’agent et les autres outils du TP.

Si vous avez Node.js 24 et préférez démarrer sans Docker, utilisez `node monolithe/serveur.mjs` à la place. L’adresse est identique. Aucune installation npm n’est nécessaire pour jouer. Choisissez un seul mode à la fois.

## Lancer le projet en trois services

L’espace `projet/services/` contient une première version de la plateforme en trois services métier : Facturation, Location et Hébergement. Traefik est leur point d’entrée public local; les ports des services métier ne sont pas publiés sur l’hôte.

Avant le premier démarrage, créez un utilisateur Basic Auth local. Le mot de passe est demandé de façon interactive, puis seul son hash bcrypt est écrit dans `.local/traefik-users` (dossier ignoré par Git) :

```powershell
New-Item -ItemType Directory -Force .local | Out-Null
$credential = Get-Credential -Message "Identifiants de la passerelle GameHost"
$password = $credential.GetNetworkCredential().Password
$password | docker run --rm -i httpd:2-alpine htpasswd -nBi $credential.UserName | Out-File -Encoding ascii .local\traefik-users
```

Le compte est partagé par l’API et les URLs de jeu. N’ajoutez pas le fichier d’utilisateurs au dépôt. Ensuite, démarrez la pile depuis la racine :

```sh
docker compose up --build
```

La passerelle est disponible sur `http://127.0.0.1:8080`. Location possède l’API sous `/api`; les salles et leur jeu sont sous `/rooms`. Hébergement possède l’inventaire et arbitre les allocations; Location débite avant de les demander. L’historique est servi par Location. Pour lancer aussi la démo monolithique, ajoutez `--profile demo`.
Les limites par adresse IP sont de 5 requêtes/s (burst 20) pour l’API et 20 requêtes/s (burst 40) pour le jeu. RabbitMQ reste privé sur le réseau Docker; seule sa console d’administration est liée à `127.0.0.1:15672`.
Grafana LGTM est disponible localement sur `http://127.0.0.1:3000`; le [guide d’observabilité](docs/OBSERVABILITE.md) explique comment repérer une période lente, retrouver la trace et lire la décision métier dans les journaux.

Pour tester l’API, fournissez votre nom de compte avec `curl.exe`; il demandera le mot de passe :

```powershell
curl.exe --user votre-identifiant http://127.0.0.1:8080/api/offers
```

Les détails de la passerelle sont décrits dans [le README Traefik](projet/gateway/README.md). Les contrats et configurations métier sont décrits dans les README de [Facturation](projet/services/facturation/README.md), [Location](projet/services/location/README.md) et [Hébergement](projet/services/hebergement/README.md). Les tests locaux s’exécutent avec `npm run test:services`; le test de reprise après coupure RabbitMQ et de la passerelle, qui nécessite Docker, avec `npm run test:rabbitmq`.

![Dans la démo, Sam vient de louer la salle Duo. Les deux liens ouvrent la même partie.](docs/partie.png)

## Votre première location

1. **Sam dispose de 1 000 crédits.** Louez une salle pour 300. Observez le moment où le solde change et celui où les liens apparaissent.
2. **Ouvrez les liens Joueur 1 et Joueur 2**, chacun dans un onglet ou une fenêtre du même poste. Placez les fenêtres côte à côte. Une personne lit les quatre flèches à voix haute. L’autre les reproduit au clavier ou à la souris. Échangez les rôles à chaque manche.
3. **Après cinq manches**, revenez dans l’onglet GameHost. Pendant que la salle est occupée, choisissez Lou dans le sélecteur. Que peut-elle encore faire ? Revenez sur Sam et cliquez sur **Fermer la salle**.
4. **Rechargez la page.** Retrouvez le prix de la location, le solde de 700 et la place libre. Essayez le profil Alex. Que se passe-t-il avec 250 crédits ?
5. **Nouvelle démo** ouvre une session avec les soldes de départ une fois toutes les salles fermées.

**Vous avez fermé un onglet ?** Dans le même navigateur, cliquez à nouveau sur le lien du joueur concerné. Vous reprenez votre place sans payer une nouvelle location. Si la place est occupée dans un autre navigateur, cliquez sur **Quitter** dans celui-ci ou attendez jusqu’à 30 secondes après sa fermeture.

**Quitter** libère une place dans le jeu. **Fermer la salle** termine la location pour les deux joueurs. Prenez un instant pour expliquer la différence.

## Ensuite, à vous de concevoir

Travaillez en binôme ou en trinôme avec **un seul dépôt pour l’équipe**. Une personne manipule, l’autre prédit le résultat puis vérifie ce qui s’est réellement passé. Alternez à chaque expérience. À trois, la troisième personne relève les preuves et les questions ouvertes.

| Moment | Ressource à ouvrir | Ce que vous allez faire |
| --- | --- | --- |
| M01 | [Mission et règles métier](docs/MISSION.md) | Comparer deux découpages à trois services et en retenir un. |
| M02 | [Carnet de conception](projet/CONCEPTION.md) | Décrire vos échanges et dessiner la séquence d’une location. |
| M03 et M04 | [Dossier de votre projet](projet/README.md) | Construire et lancer votre propre plateforme sous Docker Compose. |
| M05 | [Fournisseur de salles Duo](docs/FOURNISSEUR.md) | Démarrer à la demande une vraie salle Docker et faire jouer deux personnes. |
| Fin de M05 | [Laboratoire RabbitMQ](docs/RABBITMQ.md) | Publier un premier message et le retrouver après une interruption. |
| Jour 2 | [Contrats de messages](docs/RABBITMQ.md#jour-2--appliquer-ce-principe-à-votre-saga) | Piloter la saga de location et sa compensation avec RabbitMQ. |
| Jour 3 | [Carnet d’expérience](projet/EXPERIENCE.md) | Interrompre le broker, suivre une commande et démontrer la reprise. |

## Où travailler ?

- `monolithe/` contient la plateforme de départ. Le serveur, les données et le jeu sont réunis dans un même programme en fonctionnement.
- `donnees/demo.json` contient les profils fictifs, le tarif et la capacité de départ.
- `duo/` contient le jeu Relais réutilisable. Vous n’avez pas à le réécrire.
- `infrastructure/` contient le fournisseur technique facultatif pour M05.
- **`projet/` est votre espace de développement.** Votre équipe choisit les responsabilités, les noms, les langages, les interfaces et le stockage de ses services.

Conservez les fichiers de la démo pour pouvoir comparer les comportements.

## Arrêter et reprendre

Après avoir fermé la salle, faites Ctrl+C dans le terminal. Avec Compose, utilisez `docker compose down` à la racine pour retirer le conteneur de démonstration. Le volume conserve l’historique. En mode Node, les données locales restent dans `.local/`. Les deux modes ont chacun leur stockage. La progression d’une partie est en mémoire et repart à zéro au redémarrage du programme.

[Préparer le poste et résoudre un problème](docs/POSTE.md) · [Travailler avec une IA](docs/IA.md)

Cette application utilise des profils fictifs sélectionnables librement. Gardez-la sur un poste local de TP. Le sélecteur n’est pas un système d’authentification.
