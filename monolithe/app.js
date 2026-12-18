const $ = (id) => document.getElementById(id)
const credits = (n) => n.toLocaleString('fr-FR') + ' crédits'
const profil = () => $('profil').value || 'Sam'
let session,
  derniereVue = '',
  enCours = false,
  numero = 0
function element(tag, texte, classe = '') {
  const e = document.createElement(tag)
  e.textContent = texte
  e.className = classe
  return e
}
function bloc(salle) {
  const carte = element('article', '', 'partie')
  const infos = element('div', '')
  const actions = element('div', '', 'actions')
  if (salle.lien) {
    infos.append(
      element('h2', 'Votre salle est prête'),
      element('p', 'Ouvrez un lien par joueur. Pour reprendre votre place, cliquez à nouveau sur votre lien.'),
    )
    for (let n = 1; n <= 2; n++) {
      const lien = element('a', 'Joueur ' + n + ' ↗', n === 1 ? 'fort' : 'simple')
      lien.href = salle.lien + '?joueur=' + n
      lien.target = 'relais-' + salle.id + '-' + n
      actions.append(lien)
    }
  } else
    infos.append(
      element('h2', 'Préparation de la salle…'),
      element('p', 'Les liens apparaîtront ici dès que la partie sera prête.'),
    )
  const fermer = element('button', 'Fermer la salle')
  fermer.onclick = () => {
    if (
      confirm(
        'Terminer la location pour les deux joueurs ? Les ' + credits(salle.prix) + ' restent débités.',
      )
    )
      agir({ action: 'fermer', id: salle.id })
  }
  actions.append(fermer)
  carte.append(infos, actions)
  return carte
}
function afficher(v) {
  const cle = JSON.stringify(v)
  if (cle === derniereVue) return
  derniereVue = cle
  session = v.session
  if (!$('profil').options.length) {
    for (const p of v.profils) $('profil').add(new Option(p, p))
  }
  $('profil').value = v.nom
  $('solde').textContent = credits(v.solde)
  $('session').textContent = 'n° ' + session
  const reservee = !v.libres && v.locations.some((l) => !l.fin)
  $('louer').textContent = reservee
    ? 'Salle réservée · ' + credits(v.offre.prix)
    : 'Louer pour ' + credits(v.offre.prix)
  $('louer').disabled = !v.libres || v.solde < v.offre.prix
  $('dispo').className = !v.libres || v.solde < v.offre.prix ? 'plein' : ''
  $('dispo').textContent = reservee
    ? 'Votre location apparaît ci-dessous.'
    : !v.libres
      ? 'Toutes les salles sont occupées'
      : v.solde < v.offre.prix
        ? 'Solde insuffisant pour cette location'
        : v.libres === 1
          ? '1 salle disponible'
          : v.libres + ' salles disponibles'
  const ouvertes = v.locations.filter((l) => !l.fin)
  $('actives').replaceChildren(...ouvertes.map(bloc))
  $('liste').replaceChildren()
  if (!v.locations.length) {
    const vide = element('div', '', 'vide')
    const icone = element('img', '')
    icone.src = '/logo.svg'
    icone.alt = ''
    const texte = element('div', '')
    texte.append(
      element('strong', 'Aucune location pour le moment'),
      'Louez une salle pour jouer à deux sur ce poste.',
    )
    vide.append(icone, texte)
    $('liste').append(vide)
  }
  for (const l of v.locations) {
    const info = element('div', '')
    const date = new Date(l.debut).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
    info.append(
      element('strong', 'Relais · Duo'),
      element('span', date + ' · Salle ' + l.id.slice(0, 8).toUpperCase()),
    )
    const ligne = element('article', '', 'ligne')
    const statut = { ouverte: 'En cours', fermée: 'Terminée', préparation: 'Préparation' }[l.etat]
    ligne.append(
      info,
      element('b', statut, l.fin ? 'terminee' : ''),
      element('strong', '−' + credits(l.prix)),
    )
    $('liste').append(ligne)
  }
}
async function actualiser(commande) {
  const generation = ++numero
  const nom = profil()
  try {
    const reponse = await fetch('/demo/' + nom, {
      method: commande ? 'POST' : 'GET',
      headers: { 'X-GameHost': 'demo', 'Content-Type': 'application/json' },
      body: commande ? JSON.stringify(commande) : undefined,
      signal: AbortSignal.timeout(4500),
    })
    const resultat = await reponse.json()
    if (generation !== numero) return
    if (!reponse.ok) {
      $('message').textContent = resultat.message
      return
    }
    if ($('message').dataset.connexion) {
      $('message').textContent = ''
      delete $('message').dataset.connexion
    }
    afficher(resultat)
  } catch {
    if (generation !== numero) return
    $('message').dataset.connexion = '1'
    $('message').textContent = 'Connexion interrompue. Vérification automatique de votre location…'
  }
}
async function agir(commande) {
  if (enCours || !session) return
  enCours = true
  $('message').textContent = ''
  $('profil').disabled = true
  try {
    await actualiser({ ...commande, session })
  } finally {
    enCours = false
    $('profil').disabled = false
  }
}
$('profil').onchange = () => {
  sessionStorage.setItem('profil', profil())
  $('message').textContent = ''
  $('louer').disabled = true
  derniereVue = ''
  $('actives').replaceChildren()
  $('liste').replaceChildren()
  actualiser()
}
$('louer').onclick = () => agir({ action: 'louer', demande: crypto.randomUUID() })
$('reset').onclick = () => {
  if (confirm('Ouvrir une nouvelle démo pour tous les profils et retrouver les soldes de départ ?'))
    agir({ action: 'recommencer' })
}
async function init() {
  await actualiser()
  const memoire = sessionStorage.getItem('profil')
  if (memoire !== profil() && [...$('profil').options].some((o) => o.value === memoire)) {
    $('profil').value = memoire
    $('louer').disabled = true
    $('actives').replaceChildren()
    $('liste').replaceChildren()
    await actualiser()
  }
  setInterval(() => {
    if (!enCours) actualiser()
  }, 1000)
}
init()
