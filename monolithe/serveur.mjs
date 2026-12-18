// GameHost avant le projet de refonte. Un processus, une base et une seule livraison.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { creerPartie } from '../duo/jeu.mjs'

const fichier = (nom) => readFileSync(new URL(nom, import.meta.url))
const { offre, capacite, profils, preparationMs } = JSON.parse(fichier('../donnees/demo.json'))
const dossier = process.env.DOSSIER || fileURLToPath(new URL('../.local/monolithe/', import.meta.url))
mkdirSync(dossier, { recursive: true })
const db = new DatabaseSync(join(dossier, 'gamehost.sqlite'))
const sql = (texte) => db.prepare(texte)
db.exec(`
 CREATE TABLE IF NOT EXISTS demo (numero INTEGER PRIMARY KEY);
 INSERT INTO demo SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM demo);
 CREATE TABLE IF NOT EXISTS joueurs (
   session INTEGER, nom TEXT, solde INTEGER CHECK (solde>=0), PRIMARY KEY(session, nom)
 );
 CREATE TABLE IF NOT EXISTS locations (
   id TEXT PRIMARY KEY, session INTEGER, nom TEXT, demande TEXT, prix INTEGER,
   debut INTEGER, ouverture INTEGER, fin INTEGER, UNIQUE(session, nom, demande)
 );
`)
const session = () => sql('SELECT numero FROM demo').get().numero
function comptes() {
  for (const [nom, solde] of Object.entries(profils))
    sql('INSERT OR IGNORE INTO joueurs VALUES(?,?,?)').run(session(), nom, solde)
}
comptes()

// La progression du jeu est volatile. Une salle active retrouve son adresse au redémarrage.
const parties = new Map()
for (const salle of sql('SELECT * FROM locations WHERE fin IS NULL').all())
  parties.set(salle.id, creerPartie(salle.ouverture))

function tableau(nom) {
  const numero = session()
  const { solde } = sql('SELECT solde FROM joueurs WHERE session=? AND nom=?').get(numero, nom)
  const locations = sql(
    'SELECT id,prix,debut,ouverture,fin FROM locations WHERE session=? AND nom=? ORDER BY debut DESC,rowid DESC',
  ).all(numero, nom)
  for (const location of locations) {
    location.etat = location.fin ? 'fermée' : Date.now() < location.ouverture ? 'préparation' : 'ouverte'
    if (location.etat === 'ouverte') location.lien = '/salle/' + location.id + '/'
  }
  return {
    session: numero,
    nom,
    profils: Object.keys(profils),
    solde,
    offre,
    capacite,
    libres: capacite - parties.size,
    locations,
  }
}

function exiger(condition, message, statut = 409) {
  if (!condition) throw Object.assign(Error(message), { statut })
}

// Toutes les règles de la démo portent sur les mêmes données locales.
function agir(nom, commande) {
  const numero = session()
  exiger(commande?.session === numero, 'La démo a changé. Actualisez la page.')
  db.exec('BEGIN IMMEDIATE')
  let ajouter, retirer
  try {
    if (commande.action === 'louer') {
      const { demande } = commande
      exiger(
        typeof demande === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(demande),
        'Référence attendue.',
        400,
      )
      const existe = sql('SELECT id FROM locations WHERE session=? AND nom=? AND demande=?').get(
        numero,
        nom,
        demande,
      )
      if (!existe) {
        const { solde } = sql('SELECT solde FROM joueurs WHERE session=? AND nom=?').get(numero, nom)
        exiger(solde >= offre.prix, 'Solde insuffisant pour cette location.')
        exiger(parties.size < capacite, 'Toutes les salles sont occupées.')
        const debut = Date.now(),
          ouverture = debut + preparationMs,
          id = randomUUID()
        ajouter = { id, jeu: creerPartie(ouverture) }
        sql('UPDATE joueurs SET solde=solde-? WHERE session=? AND nom=?').run(offre.prix, numero, nom)
        sql('INSERT INTO locations VALUES(?,?,?,?,?,?,?,NULL)').run(
          id,
          numero,
          nom,
          demande,
          offre.prix,
          debut,
          ouverture,
        )
      }
    } else if (commande.action === 'fermer') {
      exiger(typeof commande.id === 'string', 'Salle inconnue.', 404)
      const location = sql('SELECT * FROM locations WHERE session=? AND nom=? AND id=?').get(
        numero,
        nom,
        commande.id,
      )
      exiger(location, 'Salle inconnue.', 404)
      if (!location.fin) {
        sql('UPDATE locations SET fin=? WHERE id=?').run(Date.now(), location.id)
        retirer = location.id
      }
    } else if (commande.action === 'recommencer') {
      exiger(!parties.size, 'Fermez les salles actives avant de recommencer.')
      db.exec('UPDATE demo SET numero=numero+1')
      comptes()
    } else exiger(false, 'Action inconnue.', 400)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  if (ajouter) parties.set(ajouter.id, ajouter.jeu)
  if (retirer) parties.delete(retirer)
}

const pages = new Map(
  Object.entries({
    '/': ['index.html', 'text/html'],
    '/style.css': ['style.css', 'text/css'],
    '/app.js': ['app.js', 'text/javascript'],
    '/ile.svg': ['ile.svg', 'image/svg+xml'],
    '/logo.svg': ['logo.svg', 'image/svg+xml'],
  }).map(([url, [nom, type]]) => [url, { contenu: fichier(nom), type }]),
)
const serveur = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  function json(statut, valeur) {
    res.writeHead(statut, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(valeur))
  }
  const path = req.url.split('?')[0]
  try {
    const page = pages.get(path)
    if (page && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': page.type + '; charset=utf-8',
        'Content-Security-Policy': "default-src 'self'; base-uri 'none'; frame-ancestors 'none'",
      })
      return res.end(page.contenu)
    }
    if (path === '/sante') return json(200, { pret: true })
    const salle = path.match(/^\/salle\/([a-f0-9-]{36})(\/.*)$/)
    if (salle) {
      const partie = parties.get(salle[1])
      if (!partie) return json(410, { message: 'Cette salle est fermée.' })
      return partie(req, res, salle[2])
    }
    const route = path.match(/^\/demo\/([a-zA-Z]+)$/)
    exiger(route && Object.hasOwn(profils, route[1]), 'Page inconnue.', 404)
    const nom = route[1]
    if (req.method === 'POST') {
      exiger(req.headers['x-gamehost'] === 'demo', 'En-tête de démonstration requis.', 403)
      exiger(
        !req.headers.origin || req.headers.origin === 'http://' + req.headers.host,
        'Origine refusée.',
        403,
      )
      let texte = ''
      req.setEncoding('utf8')
      for await (const morceau of req) {
        texte += morceau
        exiger(texte.length < 4096, 'Données trop longues.', 413)
      }
      agir(nom, JSON.parse(texte))
    } else exiger(req.method === 'GET', 'Méthode refusée.', 405)
    json(200, tableau(nom))
  } catch (error) {
    if (error instanceof SyntaxError) return json(400, { message: 'JSON incorrect.' })
    if (!error.statut) console.error(error.message)
    json(error.statut || 500, { message: error.statut ? error.message : 'Erreur de la démo.' })
  }
})
serveur.listen(Number(process.env.PORT || 3200), process.env.HOST || '127.0.0.1', () => {
  const { port } = serveur.address()
  console.log('GameHost prêt sur http://127.0.0.1:' + port)
  process.send?.({ port })
})
