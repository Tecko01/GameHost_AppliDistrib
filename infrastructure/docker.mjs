// Adaptateur pour le moteur du poste. Les paramètres Docker sont fixés ici.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const image = 'gamehost-starter-duo:tp'
const docker = (...args) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    timeout: 45000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
export const equipeValide = (s) => typeof s === 'string' && /^[a-z0-9]{1,14}$/.test(s)
export const referenceValide = (s) => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(s)

export function preparer() {
  const contexte = docker('context', 'show')
  const cible = docker('context', 'inspect', contexte, '--format', '{{.Endpoints.docker.Host}}')
  const local = (s) => s.startsWith('unix:///') || s.startsWith('npipe:////./pipe/')
  if (!local(cible) || (process.env.DOCKER_HOST && !local(process.env.DOCKER_HOST)))
    throw Error('Choisissez un moteur Docker local de TP.')
  if (docker('info', '--format', '{{.OSType}}') !== 'linux')
    throw Error('Utilisez des conteneurs Linux.')
  console.log('Préparation de Relais avec le moteur ' + contexte)
  execFileSync('docker', ['build', '-t', image, fileURLToPath(new URL('../duo/', import.meta.url))], {
    windowsHide: true,
    stdio: 'inherit',
    timeout: 180000,
  })
}

// L'équipe vient de la configuration locale. Les appels HTTP ne choisissent ni
// le nom de l'image, ni une commande à exécuter, ni un chemin du poste.
export function fournisseur(equipe) {
  if (!equipeValide(equipe)) throw Error('Nom d’équipe invalide')
  const nom = (ref) => 'ghstarter-' + equipe + '-' + ref
  const marque = 'fr.gamehost.kit=starter'
  const groupe = 'fr.gamehost.equipe=' + equipe
  const etiquette = 'fr.gamehost.reference'
  function inventaire() {
    const ids = docker(
      'ps',
      '-aq',
      '--no-trunc',
      '--filter',
      'label=' + marque,
      '--filter',
      'label=' + groupe,
    )
      .split(/\s+/)
      .filter(Boolean)
    if (ids.length === 0) return []
    const conteneurs = JSON.parse(docker('container', 'inspect', ...ids))
    return conteneurs.map((c) => {
      const ref = c.Config.Labels[etiquette]
      if (
        !referenceValide(ref) ||
        c.Name !== '/' + nom(ref) ||
        c.Config.Image !== image ||
        c.Config.Labels['fr.gamehost.equipe'] !== equipe ||
        c.Config.Labels['fr.gamehost.kit'] !== 'starter'
      )
        throw Error('Identité inattendue, aucune modification effectuée.')
      const port = c.NetworkSettings.Ports?.['8080/tcp']?.find((p) => p.HostIp === '127.0.0.1')?.HostPort
      return {
        reference: ref,
        id: c.Id,
        etat: c.State.Running ? c.State.Health?.Status || 'running' : c.State.Status,
        adresse: port ? 'http://127.0.0.1:' + port : null,
      }
    })
  }
  function ouvrir(reference, delaiMs) {
    if (!referenceValide(reference) || !Number.isInteger(delaiMs) || delaiMs < 0 || delaiMs > 60000)
      throw Error('Paramètres invalides')
    const liste = inventaire()
    const existante = liste.find((i) => i.reference === reference)
    if (existante) return { statut: 200, instance: existante }
    // Garde-fou du poste de TP, indépendant des places que votre plateforme vend.
    if (liste.length >= 5)
      throw Object.assign(Error('Limite technique de cinq conteneurs atteinte.'), { statut: 409 })
    docker(
      'run',
      '--name',
      nom(reference),
      '--pull=never',
      '--detach',
      '--read-only',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges:true',
      '--memory=128m',
      '--cpus=0.5',
      '--pids-limit=64',
      '-p',
      '127.0.0.1::8080',
      '-e',
      'DELAI_MS=' + delaiMs,
      '--label',
      marque,
      '--label',
      groupe,
      '--label',
      etiquette + '=' + reference,
      image,
    )
    const instance = inventaire().find((i) => i.reference === reference)
    if (!instance) throw Error('Création non confirmée')
    return { statut: 201, instance }
  }
  function fermer(reference) {
    const actif = inventaire().find((i) => i.reference === reference)
    if (!actif) return { reference, etat: 'absente' }
    docker('stop', '-t', '3', actif.id)
    docker('rm', actif.id)
    return { reference, etat: 'fermée' }
  }
  return { inventaire, ouvrir, fermer }
}
