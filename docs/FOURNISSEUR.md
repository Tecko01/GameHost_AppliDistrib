# M05 · Ouvrir de vraies salles Docker

**À utiliser après votre conception.** Le monolithe héberge Relais en mémoire dans son propre processus. Pour M05, votre plateforme doit démarrer le même jeu dans un nouveau conteneur à chaque location. La page du jeu et ses règles sont déjà fournies dans `duo/`.

## Pourquoi un outil sur le poste ?

Une application dans un conteneur ne dispose pas automatiquement des commandes du moteur Docker. Pour le TP, un petit programme local, appelé **agent**, effectue quatre opérations techniques. Vous lui demandez par exemple d’ouvrir la salle GH-42. Il exécute la commande Docker avec une image prédéfinie et renvoie l’adresse du jeu. Vos applications n’ont pas besoin du socket Docker.

```mermaid
flowchart LR
  P[Votre programme] -->|Demande HTTP| A[Agent local]
  A -->|Crée ou retire| S[Conteneur Relais]
  J[Deux fenêtres du poste] -->|Adresse locale du jeu| S
```

Le dessin montre uniquement le fournisseur technique. Votre équipe décide qui l’appelle, quand et avec quelle référence. L’agent ignore les comptes, les prix, les achats et les règles de capacité commerciale.

## Essayer avant de coder

Ouvrez deux terminaux **à la racine du dépôt**. Prévoyez Docker Desktop en mode Linux et Node.js 24 sur le poste de TP. Le monolithe peut être arrêté. Utilisez un moteur local dédié et vérifiez sa cible avec `docker context show`.

**Terminal 1.** Remplacez `alpha` par le nom de votre équipe, de 1 à 14 lettres minuscules ou chiffres. Gardez cette fenêtre ouverte.

```sh
node infrastructure/agent.mjs alpha
```

L’agent construit l’image `gamehost-starter-duo:tp`, écoute sur `127.0.0.1:18181` et crée `.local/agent.env`. Une nouvelle clé est générée à chaque démarrage.

**Terminal 2.** Lancez une salle avec un délai de préparation de 2 000 ms.

```sh
node outils/duo.mjs ouvrir GH-42 2000
node outils/duo.mjs lire GH-42
node outils/duo.mjs liste
```

Ouvrez l’adresse du champ `adresse` dans deux fenêtres de ce poste. Une fois la préparation terminée, cliquez dans chacune sur **Rejoindre la salle**. La réponse de `GET /health` sur cette adresse passe de 503 à 200 avec `{"pret":true,"salle":"…"}`. Le moment d’attribution du port et le moment où le jeu accepte les joueurs peuvent différer.

Après la partie, fermez la salle et observez à nouveau l’inventaire.

```sh
node outils/duo.mjs fermer GH-42
node outils/duo.mjs liste
```

Arrêtez l’agent avec Ctrl+C après avoir fermé les salles. Les instances ont un cycle de vie indépendant de votre projet Compose. Si l’agent a été interrompu, relancez-le avec le même nom d’équipe pour les retrouver.

## Appeler l’agent depuis votre programme

Votre programme côté serveur peut utiliser **n’importe quel langage disposant d’un client HTTP**. Les quatre opérations exigent l’en-tête `Authorization: Bearer <valeur de GAMEHOST_CLE>`. Pour un envoi JSON, indiquez aussi `Content-Type: application/json`.

| Opération | Requête | Résultat |
| --- | --- | --- |
| Créer | `POST /instances` avec `{"reference":"GH-42","delaiMs":2000}` | `201` pour une création. `200` si cette référence existe encore. |
| Lire | `GET /instances/GH-42` | `200` et description, ou `404` en cas d’absence. |
| Inventorier | `GET /instances` | `200` et liste des instances de l’équipe, éventuellement vide. |
| Retirer | `DELETE /instances/GH-42` | `200` et état `fermée` ou `absente`. |

La référence accepte entre 1 et 40 lettres ASCII, chiffres, tirets ou soulignements. Le délai optionnel est un entier entre 0 et 60 000 ms. Après suppression, la même référence peut démarrer une nouvelle instance. Le fournisseur ne garde aucun historique de vos commandes.

Exemple de réponse dont les valeurs dépendent du poste et de l’instance créée.

```json
{
  "reference": "GH-42",
  "id": "09bc81f2...",
  "etat": "starting",
  "adresse": "http://127.0.0.1:49173"
}
```

`id` identifie le conteneur Docker. `reference` est votre identifiant technique. Le code affiché dans Relais identifie la partie. Le champ `etat` reprend l’observation Docker, par exemple `starting` ou `healthy`.

### Choisir la bonne adresse

- **Depuis le poste**, utilisez `http://127.0.0.1:18181` pour l’agent.
- **Depuis un conteneur sous Docker Desktop**, utilisez `GAMEHOST_AGENT` fourni dans `.local/agent.env`. Sa valeur par défaut est `http://host.docker.internal:18181`.
- **Depuis le navigateur du joueur**, ouvrez le champ `adresse` de la salle. Cette URL cible le poste du joueur. Elle n’est pas l’adresse de l’agent.

Si votre fichier Compose se trouve dans `projet/compose.yaml`, vous pouvez ajouter les lignes suivantes sous le seul programme que vous avez choisi pour appeler l’agent.

```yaml
env_file:
  - ../.local/agent.env
```

Votre programme lit `GAMEHOST_AGENT` et `GAMEHOST_CLE` dans son environnement. Quand l’agent redémarre, recréez le conteneur appelant pour charger la nouvelle clé. Gardez cette clé hors de Git, des journaux, du navigateur et des conversations avec une IA. Aucun appel de contrôle depuis une page web n’est prévu.

### En cas de difficulté

| Observation | Vérification |
| --- | --- |
| `400` | Vérifiez les champs JSON, la référence et le délai. |
| `403` | Vérifiez la clé de ce lancement et l’absence d’appel depuis le navigateur. |
| `409` | L’agent impose un plafond technique de cinq conteneurs par équipe. Vérifiez l’inventaire et fermez les salles inutilisées. Ce plafond est distinct de la capacité du sujet. |
| `503` côté agent | Examinez le terminal de l’agent et l’inventaire de l’équipe avant de décider de la suite. |
| `503` côté jeu | La partie est encore en préparation. |
| Le poste joint l’agent mais le conteneur ne le joint pas | Vérifiez que vous utilisez Docker Desktop et l’adresse du poste depuis le conteneur. Sur Docker Engine Linux natif, la boucle locale de l’hôte peut être inaccessible. Le client de terminal permet de tester le fournisseur depuis le poste. |

La configuration du TP limite l’écoute au poste. N’exposez pas l’agent sur le réseau de l’établissement. N’ajoutez pas de commande shell libre et ne montez pas le socket Docker dans votre application.
