import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as attendre } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export async function poste() {
  const dir = mkdtempSync(join(tmpdir(), 'gamehost-etudiant-'))
  let enfant, url
  async function lancer() {
    enfant = fork('monolithe/serveur.mjs', [], {
      windowsHide: true,
      env: { ...process.env, PORT: '0', HOST: '127.0.0.1', DOSSIER: dir },
    })
    const [pret] = await once(enfant, 'message', { signal: AbortSignal.timeout(12000) })
    url = 'http://127.0.0.1:' + pret.port
    return url
  }
  async function arreter() {
    if (enfant?.exitCode === null && !enfant.killed) {
      const fin = once(enfant, 'exit')
      enfant.kill()
      await fin
    }
  }
  return {
    lancer,
    arreter,
    fermer: async () => {
      await arreter()
      rmSync(dir, { recursive: true, maxRetries: 5, retryDelay: 200 })
    },
  }
}
export async function appel(url, nom = 'Sam', action, statut = 200) {
  const r = await fetch(url + '/demo/' + nom, {
    method: action ? 'POST' : 'GET',
    headers: { 'X-GameHost': 'demo', 'Content-Type': 'application/json' },
    body: action ? JSON.stringify(action) : undefined,
    signal: AbortSignal.timeout(5000),
  })
  const json = await r.json()
  assert.equal(r.status, statut, JSON.stringify(json))
  return json
}
export async function disponible(url, nom) {
  for (let essai = 0; essai < 80; essai++) {
    const salle = (await appel(url, nom)).locations.find((l) => l.lien)
    if (salle) return salle
    await attendre(120)
  }
  throw Error('Aucune adresse disponible')
}

export async function jouer(url) {
  const requete = async (chemin, cle, statut = 200) => {
    const r = await fetch(url + chemin, {
      method: 'POST',
      headers: { 'X-Duo': '1', 'X-Player': cle || '' },
    })
    assert.equal(r.status, statut)
    return r.json()
  }
  const a = await requete('join'),
    b = await requete('join')
  assert.equal(a.room, b.room)
  assert.notEqual(a.player, b.player)
  await requete('join', '', 409)
  for (let manche = 0; manche < 5; manche++) {
    const [dicte, recoit] = manche % 2 ? [b, a] : [a, b]
    const s = await requete('state', dicte.key)
    let jeu = await requete('state', recoit.key)
    assert.equal(jeu.seq, null)
    assert.equal(s.seq.length, 4)
    if (!manche) {
      jeu = await requete('press/' + ((s.seq[0] + 1) % 4) + '/' + jeu.version, recoit.key)
      assert.equal(jeu.mistakes, 1)
    }
    for (const direction of s.seq)
      jeu = await requete('press/' + direction + '/' + jeu.version, recoit.key)
    assert.equal(jeu.round, manche + 1)
  }
  assert.equal((await requete('restart', a.key)).round, 0)
  await requete('leave', a.key)
  const c = await requete('join')
  assert.equal(c.player, a.player)
}
export async function parcours(url) {
  const sam = await appel(url)
  const commande = { session: sam.session, action: 'louer', demande: randomUUID() }
  const achat = await appel(url, 'Sam', commande)
  assert.equal(achat.solde, 700)
  const salle = await disponible(url, 'Sam')
  await jouer(url + salle.lien)
  const fin = await appel(url, 'Sam', { session: sam.session, action: 'fermer', id: salle.id })
  assert.equal(fin.libres, 1)
  assert.equal(fin.solde, 700)
  assert.equal((await fetch(url + salle.lien)).status, 410)
}
