import test from 'node:test'
import assert from 'node:assert/strict'
import { appel, poste, parcours, disponible } from './support.mjs'
const achat = { action: 'louer', session: 1, demande: 'ma-demande' }
const reset = { action: 'recommencer', session: 1 }
function essai(titre, fn) {
  test(titre, async () => {
    const h = await poste()
    try {
      await fn(await h.lancer(), h)
    } finally {
      await h.fermer()
    }
  })
}
essai('Relais · deux joueurs, cinq manches, refus du troisième joueur, arrêt', parcours)
essai('Relais · place choisie, reprise dans un autre onglet et départ', async (url) => {
  await appel(url, 'Sam', achat)
  const { lien } = await disponible(url, 'Sam')
  async function jeu(chemin, place, onglet, cle = '', statut = 200) {
    const r = await fetch(url + lien + chemin, {
      method: 'POST',
      headers: { 'X-Duo': '1', 'X-Seat': place, 'X-Tab': onglet, 'X-Player': cle },
    })
    assert.equal(r.status, statut)
    return r.json()
  }
  await jeu('join', '3', 'invalide', '', 400)
  const deux = await jeu('join', '2', 'a')
  assert.equal(deux.player, 1)
  assert.equal(deux.count, 1)
  await jeu('join', '2', 'autre-navigateur', '', 409)
  const reprise = await jeu('join', '2', 'b', deux.key)
  assert.equal(reprise.player, deux.player)
  assert.equal(reprise.count, 1)
  await jeu('leave', '2', 'a', deux.key, 409)
  await jeu('join', '1', 'b', deux.key, 409)
  const un = await jeu('join', '1', 'c')
  assert.equal(un.player, 0)
  assert.equal(un.count, 2)
  assert.equal(un.room, reprise.room)
  await jeu('leave', '2', 'b', reprise.key)
  assert.equal((await jeu('join', '2', 'd')).player, 1)
  assert.equal((await appel(url)).solde, 700)
})
essai('Solde insuffisant et commande invalide sans effet de bord', async (url) => {
  await appel(url, 'Alex', achat, 409)
  await appel(url, 'Sam', { ...achat, demande: '' }, 400)
  assert.equal((await appel(url, 'Alex')).solde, 250)
  assert.equal((await appel(url)).libres, 1)
  assert.equal((await appel(url)).locations.length, 0)
})
essai('Une seule place pour deux acheteurs simultanés', async (url) => {
  const resultats = await Promise.all(
    ['Sam', 'Lou'].map((n) =>
      fetch(url + '/demo/' + n, {
        method: 'POST',
        headers: { 'X-GameHost': 'demo' },
        body: JSON.stringify(achat),
      }),
    ),
  )
  assert.deepEqual(resultats.map((r) => r.status).sort(), [200, 409])
  assert.equal((await appel(url)).solde + (await appel(url, 'Lou')).solde, 1700)
})
essai('Trois envois puis relecture, fermeture répétée et nouvel achat', async (url) => {
  const reponses = await Promise.all([1, 2, 3].map(() => appel(url, 'Sam', achat)))
  assert.equal(new Set(reponses.map((x) => x.locations[0].id)).size, 1)
  const salle = reponses[0].locations[0]
  assert.equal(salle.etat, 'préparation')
  assert.equal(salle.lien, undefined)
  const fermer = { action: 'fermer', id: salle.id, session: 1 }
  await appel(url, 'Lou', fermer, 404)
  await appel(url, 'Sam', reset, 409)
  await appel(url, 'Sam', fermer)
  assert.equal((await appel(url, 'Sam', fermer)).libres, 1)
  assert.equal((await appel(url, 'Sam', achat)).solde, 700)
  assert.equal((await appel(url, 'Sam', { ...achat, demande: 'achat-deux' })).solde, 400)
})
essai('Une salle subsiste au redémarrage, la nouvelle démo isole les anciens achats', async (url, h) => {
  await appel(url, 'Sam', achat)
  const a = await disponible(url, 'Sam')
  await h.arreter()
  const nouvelle = await h.lancer()
  const b = await disponible(nouvelle, 'Sam')
  assert.equal(a.lien, b.lien)
  assert.equal((await fetch(nouvelle + b.lien + 'health')).status, 200)
  await appel(nouvelle, 'Sam', { action: 'fermer', id: b.id, session: 1 })
  const demo = await appel(nouvelle, 'Sam', reset)
  assert.equal(demo.solde, 1000)
  assert.equal(demo.session, 2)
  assert.equal(demo.locations.length, 0)
  await appel(nouvelle, 'Sam', achat, 409)
})
