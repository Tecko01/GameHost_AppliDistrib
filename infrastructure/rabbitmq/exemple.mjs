// Essai de transport indépendant du métier de GameHost.
// Trois commandes pour produire, recevoir, et observer une seconde livraison.
import {connect} from 'amqplib'
import {randomUUID} from 'node:crypto'
const connexion=await connect({hostname:'rabbitmq',username:'tp',password:process.env.RABBIT_PASSWORD})
try {
 const canal=await connexion.createConfirmChannel()
 const file='atelier.salutations'
 await canal.assertQueue(file,{durable:true})
 const [action,texte='Bonjour au binôme']=process.argv.slice(2)
 if(action==='envoyer'){
   const messageId=randomUUID()
   canal.sendToQueue(file,Buffer.from(texte),{persistent:true,messageId})
   await canal.waitForConfirms()
   console.log('Publication confirmée',messageId)
 }else{
   const livraison=await canal.get(file,{noAck:false})
   if(!livraison)console.log('File vide')
   else{
     console.log('Message',livraison.properties.messageId,livraison.content.toString())
     console.log('Déjà livré',livraison.fields.redelivered)
     if(action==='recevoir'){
       canal.ack(livraison)
       console.log('Traitement acquitté')
     }else console.log('Fermeture du canal sans ACK')
   }
 }
 await canal.close()
}finally{await connexion.close()}
