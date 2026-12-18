import { fork, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parseEnv } from 'node:util'
import { setTimeout as attendre } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { fournisseur } from '../infrastructure/docker.mjs'
import { appel, parcours, jouer } from './support.mjs'

const equipe = 'tp' + randomBytes(5).toString('hex')
const projet = 'ghdemo' + equipe
const dossier = mkdtempSync(join(tmpdir(), 'gamehost-docker-'))
const configuration = join(dossier, 'agent.env')
const moteur = fournisseur(equipe)
const docker = (...args) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    timeout: 200000,
    windowsHide: true,
    env: { ...process.env, GAMEHOST_PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim()
const compose = (...args) => docker('compose', '--profile', 'demo', '-p', projet, ...args)
const urlDemo = () => 'http://' + compose('port', 'monolithe', '8080')
let agent,
  pile = false
try {
  compose('config', '--quiet')
  pile = true
  compose('up', '--build', '-d', '--wait', '--wait-timeout', '90', 'monolithe')
  assert.equal(compose('ps', '-q').split(/\s+/).length, 1)
  await parcours(urlDemo())
  compose('up', '--force-recreate', '-d', '--wait', 'monolithe')
  const historique = await appel(urlDemo())
  assert.equal(historique.solde, 700)
  assert.equal(historique.locations[0].etat, 'fermée')
  console.log('OK · monolithe en un conteneur et historique après recréation')
  agent = fork('infrastructure/agent.mjs', [equipe], {
    windowsHide: true,
    env: { ...process.env, DOSSIER_AGENT: dossier, PORT_AGENT: '0' },
  })
  const resultat = await Promise.race([
    once(agent, 'message').then(([r]) => r),
    once(agent, 'exit').then(() => {
      throw Error('Arrêt inattendu de l’agent')
    }),
  ])
  const url = 'http://127.0.0.1:' + resultat.port + '/instances'
  const env = parseEnv(readFileSync(configuration, 'utf8'))
  const headers = { Authorization: 'Bearer ' + env.GAMEHOST_CLE, 'Content-Type': 'application/json' }
  const requete = async (method, suffixe, body, statut = 200) => {
    const r = await fetch(url + suffixe, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60000),
    })
    const data = await r.json()
    assert.equal(r.status, statut, JSON.stringify(data))
    return data
  }
  assert.equal((await fetch(url)).status, 403)
  await requete('POST', '', { reference: 'GH-42', image: 'inconnue' }, 400)
  await requete('POST', '', { reference: '../invalide' }, 400)
  await requete('POST', '', { reference: 'GH-42', delaiMs: 65000 }, 400)
  assert.deepEqual(await requete('GET', ''), [])
  console.log('OK · absence de clé et demandes invalides refusées')
  const salle = await requete('POST', '', { reference: 'GH-42', delaiMs: 8000 }, 201)
  assert.match(salle.adresse, /^http:\/\/127\.0\.0\.1:\d+$/)
  let statut
  for (let i = 0; i < 30; i++) {
    try {
      statut = (await fetch(salle.adresse + '/health', { signal: AbortSignal.timeout(600) })).status
      break
    } catch {
      await attendre(120)
    }
  }
  assert.equal(statut, 503)
  assert.equal((await requete('POST', '', { reference: 'GH-42' })).id, salle.id)
  assert.equal((await requete('GET', '')).length, 1)
  assert.equal((await requete('GET', '/GH-42')).id, salle.id)
  if (process.argv.includes('--desktop')) {
    const script =
      "fetch(process.env.GAMEHOST_AGENT+'/instances',{headers:{authorization:'Bearer '+process.env.GAMEHOST_CLE}}).then(r=>r.json()).then(a=>console.log(a[0].reference))"
    const ref = docker(
      'run',
      '--rm',
      '--read-only',
      '--cap-drop=ALL',
      '--env-file',
      configuration,
      '--pull=never',
      'gamehost-starter-duo:tp',
      'node',
      '-e',
      script,
    )
    assert.equal(ref, 'GH-42')
    console.log('OK · appel de l’agent depuis un conteneur Docker Desktop')
  }
  for (let i = 0; i < 50; i++) {
    if ((await fetch(salle.adresse + '/health')).status === 200) break
    await attendre(350)
  }
  assert.equal((await fetch(salle.adresse + '/health')).status, 200)
  await jouer(salle.adresse + '/')
  await requete('DELETE', '/GH-42')
  assert.equal((await requete('DELETE', '/GH-42')).etat, 'absente')
  await requete('GET', '/GH-42', undefined, 404)
  assert.deepEqual(await requete('GET', ''), [])
  console.log('OK · salle Docker unique, disponibilité différée, cinq manches, arrêt et inventaire vide')
  const outil = (...args) =>
    JSON.parse(
      execFileSync(process.execPath, ['outils/duo.mjs', ...args], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 60000,
        env: { ...process.env, DOSSIER_AGENT: dossier },
      }),
    )
  const temoin = outil('ouvrir', 'GH-42', '2000')
  assert.equal(outil('lire', 'GH-42').id, temoin.id)
  assert.equal(outil('liste').length, 1)
  assert.equal(outil('fermer', 'GH-42').etat, 'fermée')
  assert.deepEqual(outil('liste'), [])
  console.log('OK · commandes ouvrir, lire, liste et fermer du guide étudiant')
} finally {
  if (agent && agent.exitCode === null) {
    const fin = once(agent, 'exit')
    agent.kill()
    await fin
  }
  try {
    if (agent) moteur.fermer('GH-42')
  } finally {
    if (pile) compose('down', '--volumes', '--rmi', 'local')
    rmSync(dossier, { recursive: true, maxRetries: 4, retryDelay: 200 })
  }
}
