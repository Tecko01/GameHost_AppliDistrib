// Option de M05. La démo monolithique fonctionne entièrement sans cet agent.
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync, writeFileSync } from 'node:fs'
import { preparer, fournisseur, equipeValide, referenceValide } from './docker.mjs'

const equipe = process.argv[2]
const port = Number(process.env.PORT_AGENT || 18181)
if (!equipeValide(equipe))
  throw Error('Exemple : node infrastructure/agent.mjs alpha (1 à 14 lettres minuscules ou chiffres)')
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Port incorrect')
const cle = randomBytes(32).toString('hex')
const dossier = process.env.DOSSIER_AGENT || fileURLToPath(new URL('../.local/', import.meta.url))
const moteur = fournisseur(equipe)
preparer()
const serveur = createServer(async (req, res) => {
  function repondre(statut, resultat) {
    res.writeHead(statut, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(JSON.stringify(resultat))
  }
  if (req.headers.origin || req.headers.authorization !== 'Bearer ' + cle)
    return repondre(403, { message: 'Utilisez la clé de ce lancement depuis le serveur du TP.' })
  const route = req.url.match(/^\/instances(?:\/([a-zA-Z0-9_-]{1,40}))?$/)
  if (!route) return repondre(404, { message: 'Route inconnue.' })
  const ref = route[1]
  try {
    if (req.method === 'GET') {
      const liste = moteur.inventaire()
      if (!ref) return repondre(200, liste)
      const instance = liste.find((i) => i.reference === ref)
      return instance ? repondre(200, instance) : repondre(404, { message: 'Instance introuvable.' })
    }
    if (req.method === 'DELETE' && ref) return repondre(200, moteur.fermer(ref))
    if (req.method !== 'POST' || ref) return repondre(405, { message: 'Méthode refusée.' })
    let texte = ''
    req.setEncoding('utf8')
    for await (const morceau of req) {
      texte += morceau
      if (texte.length > 1024) return repondre(413, { message: 'Demande trop longue.' })
    }
    let demande
    try {
      demande = JSON.parse(texte)
    } catch {
      return repondre(400, { message: 'JSON incorrect.' })
    }
    const delai = demande?.delaiMs === undefined ? 0 : demande.delaiMs
    if (
      !referenceValide(demande?.reference) ||
      !Number.isInteger(delai) ||
      delai < 0 ||
      delai > 60000 ||
      Object.keys(demande).some((k) => !['reference', 'delaiMs'].includes(k))
    )
      return repondre(400, { message: 'Vérifiez la référence et le délai.' })
    const resultat = moteur.ouvrir(demande.reference, delai)
    return repondre(resultat.statut, resultat.instance)
  } catch (e) {
    console.error('Erreur technique', e.message)
    return repondre(e.statut || 503, {
      message: e.statut
        ? e.message
        : 'Échec Docker. Relisez l’inventaire et vérifiez le terminal de l’agent.',
    })
  }
})
serveur.listen(port, '127.0.0.1', () => {
  const numero = serveur.address().port
  mkdirSync(dossier, { recursive: true })
  const config = [
    'GAMEHOST_AGENT=http://host.docker.internal:' + numero,
    'GAMEHOST_CLE=' + cle,
    'GAMEHOST_EQUIPE=' + equipe,
    '',
  ].join('\n')
  writeFileSync(join(dossier, 'agent.env'), config, { mode: 0o600 })
  console.log(
    'Agent prêt pour ' +
      equipe +
      ' sur http://127.0.0.1:' +
      numero +
      ' · configuration dans .local/agent.env',
  )
  console.log('Fermez les instances de test avant Ctrl+C.')
  process.send?.({ port: numero })
})
