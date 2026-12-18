// Ce petit serveur permet aussi de lancer le jeu seul dans un conteneur.
import { createServer } from 'node:http'
import { creerPartie } from './jeu.mjs'

const delai = Number(process.env.DELAI_MS || 0)
if (!Number.isInteger(delai) || delai < 0 || delai > 60000) throw Error('Délai hors limites')
const partie = creerPartie(Date.now() + delai)
const port = Number(process.env.PORT || 8080)
createServer((req, res) => partie(req, res, req.url.split('?')[0])).listen(
  port,
  process.env.HOST || '127.0.0.1',
  () => console.log('Relais en écoute sur le port ' + port),
)
