import {execFileSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const [action,texte]=process.argv.slice(2)
const projet=process.env.TP_PROJET||'gamehosttp'
if(!/^[a-z][a-z0-9]{0,30}$/.test(projet))throw Error('Nom de projet invalide')
const cle='.local/'+projet+'-rabbitmq.env'
function compose(...args){
 execFileSync('docker',['compose','--project-name',projet,'--env-file',cle,'-f','infrastructure/rabbitmq/compose.yaml',...args],{windowsHide:true,stdio:'inherit'})
}
try{
 if(action==='demarrer'){
   mkdirSync('.local',{recursive:true})
   if(!existsSync(cle))writeFileSync(cle,'RABBIT_PASSWORD='+randomBytes(20).toString('hex')+'\n',{mode:0o600,flag:'wx'})
   compose('up','--wait','--wait-timeout','90','-d','rabbitmq')
   compose('build','exemple')
   console.log('Console sur http://127.0.0.1:'+(process.env.TP_GUI_PORT||15672)+' · compte tp · mot de passe dans '+cle)
 }else if(!existsSync(cle))throw Error('Commencez par node outils/broker.mjs demarrer')
 else if(['envoyer','recevoir','interrompre'].includes(action)){
   compose('run','--rm','--no-deps','exemple',action,...(texte?[texte]:[]))
 }else if(action==='pause')compose('stop','rabbitmq')
 else if(action==='reprendre')compose('up','-d','--wait','rabbitmq')
 else if(action==='arreter')compose('down')
 else throw Error('Actions possibles : demarrer, envoyer, interrompre, recevoir, pause, reprendre et arreter')
}catch(e){console.error(e.message);process.exitCode=1}
