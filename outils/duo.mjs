// Client d'essai de l'agent, à exécuter depuis le terminal du poste.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { referenceValide } from '../infrastructure/docker.mjs'

const [action, ref, delai = '0'] = process.argv.slice(2)
try {
  if (
    !['liste', 'ouvrir', 'lire', 'fermer'].includes(action) ||
    (action !== 'liste' && !referenceValide(ref))
  )
    throw Error('Exemples : liste | ouvrir GH-42 2000 | lire GH-42 | fermer GH-42')
  const fichier = process.env.DOSSIER_AGENT
    ? join(process.env.DOSSIER_AGENT, 'agent.env')
    : new URL('../.local/agent.env', import.meta.url)
  const env = parseEnv(readFileSync(fichier, 'utf8'))
  if (!/^http:\/\/host\.docker\.internal:\d{1,5}$/.test(env.GAMEHOST_AGENT))
    throw Error('Configuration locale incorrecte.')
  const base = env.GAMEHOST_AGENT.replace('host.docker.internal', '127.0.0.1')
  const url = base + '/instances' + (['fermer', 'lire'].includes(action) ? '/' + ref : '')
  const r = await fetch(url, {
    redirect: 'error',
    method: action === 'ouvrir' ? 'POST' : action === 'fermer' ? 'DELETE' : 'GET',
    headers: { Authorization: 'Bearer ' + env.GAMEHOST_CLE, 'Content-Type': 'application/json' },
    body: action === 'ouvrir' ? JSON.stringify({ reference: ref, delaiMs: Number(delai) }) : undefined,
  })
  const resultat = await r.json()
  if (!r.ok) throw Error(resultat.message)
  console.log(JSON.stringify(resultat, null, 2))
} catch (e) {
  console.error(
    e.code === 'ENOENT' || e.message === 'fetch failed'
      ? 'Démarrez l’agent dans un autre terminal.'
      : e.message,
  )
  process.exitCode = 1
}
