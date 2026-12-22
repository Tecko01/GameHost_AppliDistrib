# Passerelle Traefik

Traefik est l’unique point d’entrée réseau des trois services métier. Son port
HTTP est lié à `127.0.0.1` uniquement. Les services Location et Hébergement
sont joignables par la passerelle sur le réseau Docker; Facturation n’est pas
connectée à ce réseau. Aucun port de service ni port AMQP n’est publié sur
l’hôte. La console RabbitMQ reste accessible localement sur le port 15672.

## Routes et protections

| Route publique | Service interne | Traitement |
| --- | --- | --- |
| `/api/*` | Location | Retire le préfixe `/api` |
| `/rooms/*` | Hébergement | Préserve le chemin pour l’API de salle et le jeu |

Les deux routes exigent le même compte Basic Auth, défini par fichier
`htpasswd`, et appliquent une limite par adresse IP : l’API accepte 5
requêtes/s avec un burst de 20; le jeu accepte 20 requêtes/s avec un burst de
40. Le header `Authorization` est supprimé avant transmission aux services.

## Identifiants locaux

À la racine du dépôt, créez `.local/traefik-users` avec un hash bcrypt. Dans
PowerShell :

```powershell
New-Item -ItemType Directory -Force .local | Out-Null
$credential = Get-Credential -Message "Identifiants de la passerelle GameHost"
$password = $credential.GetNetworkCredential().Password
$password | docker run --rm -i httpd:2-alpine htpasswd -nBi $credential.UserName | Out-File -Encoding ascii .local\traefik-users
```

Docker télécharge `httpd:2-alpine` pour exécuter `htpasswd`. La commande
enregistre uniquement le hash bcrypt; `.local/` est exclu de Git. Le fichier
doit exister avant `docker compose up --build`. Pour le stocker ailleurs,
définissez `TRAEFIK_USERS_FILE` vers son chemin absolu.

L’accès Basic Auth n’est pas chiffré par HTTP. La liaison à localhost convient
au TP sur un poste local; ne publiez pas ce port sur un réseau ou Internet sans
mettre en place TLS et une politique d’accès adaptée.

## Configuration et vérification

- `GATEWAY_HTTP_PORT` (8080) change le port local de la passerelle.
- `TP_GUI_PORT` (15672) change le port local de l’administration RabbitMQ.
- `projet/gateway/dynamic.yml` contient les routes, les middlewares et les
  limites; le fichier est monté en lecture seule.
- `npm run test:rabbitmq` démarre une pile Compose isolée avec des identifiants
  éphémères et vérifie l’authentification, les routes, les limites de débit API
  et jeu, la reprise RabbitMQ, le succès et les refus définitifs.
