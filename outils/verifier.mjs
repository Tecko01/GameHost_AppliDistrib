// Diagnostic en lecture seule. Aucun téléchargement, aucun démarrage de conteneur.
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync } from 'node:fs'

function commande(...args) {
  const etat = spawnSync('docker', args, { encoding: 'utf8', timeout: 12000, windowsHide: true })
  return etat.status === 0 ? etat.stdout.trim() : null
}
async function libre(port) {
  const serveur = createServer()
  return new Promise((ok) => {
    serveur.on('error', () => ok(false))
    serveur.listen(port, '127.0.0.1', () => serveur.close(() => ok(true)))
  })
}
function controle(ok, titre, detail) {
  console.log((ok ? '[OK] ' : '[À vérifier] ') + titre + ' · ' + detail)
  return ok
}
const node = controle(
  Number(process.versions.node.split('.')[0]) >= 24,
  'Node.js',
  process.version + ' (24 conseillé)',
)
const contenu = controle(
  ['monolithe/serveur.mjs', 'donnees/demo.json', 'duo/index.html', 'compose.yaml'].every((p) =>
    existsSync(p),
  ),
  'Dossier',
  'Exécuter depuis la racine du dépôt',
)
const port = Number(process.env.PORT || 3200)
const entree = controle(
  await libre(port),
  'Port local ' + port,
  'En cas de conflit, vérifier si la démo est déjà ouverte',
)
const version = commande('compose', 'version', '--short')
const compose = controle(
  Boolean(version) && commande('compose', 'config', '--quiet') !== null,
  'Docker Compose',
  version || 'Vérifier l’installation',
)
const cible = commande('context', 'show')
const moteur = controle(
  commande('info', '--format', '{{.OSType}}') === 'linux',
  'Docker Linux',
  cible || 'Vérifier que Docker est démarré',
)
const portAgent = Number(process.env.PORT_AGENT || 18181)
const dispo = controle(
  await libre(portAgent),
  'Port de l’outil de M05',
  portAgent + ' (inutile pour lancer le monolithe)',
)
console.log(
  node && entree && contenu
    ? 'Démo avec Node.js disponible · node monolithe/serveur.mjs'
    : 'Vérifiez les prérequis de la démo locale.',
)
console.log(
  compose && moteur && contenu
    ? 'Démo Docker disponible · docker compose up --build'
    : 'La démo Node.js peut fonctionner sans Docker.',
)
if (![node, contenu, entree, compose, moteur, dispo].every(Boolean)) process.exitCode = 1
