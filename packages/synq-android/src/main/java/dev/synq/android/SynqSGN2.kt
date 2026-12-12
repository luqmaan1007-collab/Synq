package dev.synq.android

import java.security.*
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** Signed ephemeral SGN/2 exchange. Requires an Android provider with Ed25519/X25519 (API 33+). */
class SynqSGN2 private constructor(private val signing: KeyPair) {
    data class Hello(val role:String,val callId:String,val deviceId:String,val nonce:String,val signingKey:String,val agreementKey:String,val signature:String)
    data class State(val hello:Hello,val ephemeral:KeyPair,val expectedPeerId:String)
    data class Session(val key:ByteArray,val confirmationKey:ByteArray,val transcriptHash:ByteArray,val role:String,val peerDeviceId:String,val callId:String)
    val deviceId:String
    val signingPublicKey:String
    init {
        val raw=signing.public.encoded.takeLast(32).toByteArray()
        signingPublicKey=b64(raw)
        deviceId="synq:"+b64(MessageDigest.getInstance("SHA-256").digest(raw)).take(32)
    }

    fun begin(role:String,callId:String,expectedPeerId:String):State {
        require(role=="initiator"||role=="responder");uuid(callId);require(expectedPeerId.isNotBlank()&&expectedPeerId!=deviceId)
        val ephemeral=KeyPairGenerator.getInstance("X25519").generateKeyPair()
        val nonce=ByteArray(32).also(SecureRandom()::nextBytes)
        val unsigned=Hello(role,callId,deviceId,b64(nonce),signingPublicKey,b64(ephemeral.public.encoded.takeLast(32).toByteArray()),"")
        val sig=Signature.getInstance("Ed25519").run{initSign(signing.private);update(canonical(unsigned));b64(sign())}
        return State(unsigned.copy(signature=sig),ephemeral,expectedPeerId)
    }

    fun accept(state:State,peer:Hello):Pair<Session,String> {
        val local=state.hello
        require(peer.role!=local.role&&peer.callId==local.callId&&peer.deviceId==state.expectedPeerId)
        val peerRaw=un64(peer.signingKey);require(peerRaw.size==32)
        val expected="synq:"+b64(MessageDigest.getInstance("SHA-256").digest(peerRaw)).take(32)
        require(expected==peer.deviceId) { "SGN identity binding failed" }
        val signingPrefix=byteArrayOf(0x30,0x2a,0x30,0x05,0x06,0x03,0x2b,0x65,0x70,0x03,0x21,0x00)
        val verifyKey=KeyFactory.getInstance("Ed25519").generatePublic(X509EncodedKeySpec(signingPrefix+peerRaw))
        val unsigned=peer.copy(signature="")
        require(Signature.getInstance("Ed25519").run{initVerify(verifyKey);update(canonical(unsigned));verify(un64(peer.signature))}) { "SGN signature invalid" }
        val remoteRaw=un64(peer.agreementKey);require(remoteRaw.size==32)
        val xPrefix=byteArrayOf(0x30,0x2a,0x30,0x05,0x06,0x03,0x2b,0x65,0x6e,0x03,0x21,0x00)
        val remote=KeyFactory.getInstance("X25519").generatePublic(X509EncodedKeySpec(xPrefix+remoteRaw))
        val agreement=KeyAgreement.getInstance("X25519").run{init(state.ephemeral.private);doPhase(remote,true);generateSecret()}
        val initiator=if(local.role=="initiator")local else peer
        val responder=if(local.role=="responder")local else peer
        val transcript=uuid(local.callId)+canonical(initiator.copy(signature=""))+canonical(responder.copy(signature=""))
        val transcriptHash=MessageDigest.getInstance("SHA-256").digest(transcript)
        val prk=hmac(transcriptHash,agreement)
        val material=hkdfExpand(prk,"Synq SGN/2 session keys".toByteArray(),64)
        val session=Session(material.copyOfRange(0,32),material.copyOfRange(32,64),transcriptHash,local.role,peer.deviceId,local.callId)
        val confirmation=confirmation(session)
        material.fill(0);agreement.fill(0)
        return session to confirmation
    }

    companion object {
        fun create():SynqSGN2=SynqSGN2(KeyPairGenerator.getInstance("Ed25519").generateKeyPair())
        fun verifyConfirmation(session:Session,peerRole:String,proof:String):Boolean {
            if(peerRole==session.role)return false
            val expected=hmac(session.confirmationKey,"Synq SGN/2 key-confirm|$peerRole|".toByteArray()+session.transcriptHash)
            return MessageDigest.isEqual(expected,un64(proof))
        }
        private fun confirmation(s:Session)=b64(hmac(s.confirmationKey,"Synq SGN/2 key-confirm|${s.role}|".toByteArray()+s.transcriptHash))
        private fun canonical(h:Hello):ByteArray {
            fun q(v:String)="\""+v.replace("\\","\\\\").replace("\"","\\\"")+"\""
            return ("["+listOf("SGN/2",h.role,h.callId,h.deviceId,h.nonce,h.signingKey,h.agreementKey).joinToString(",",transform=::q)+"]").toByteArray(Charsets.UTF_8)
        }
        private fun uuid(s:String):ByteArray { val h=s.replace("-","");require(h.matches(Regex("[0-9a-fA-F]{32}")));return ByteArray(16){h.substring(it*2,it*2+2).toInt(16).toByte()} }
        private fun b64(b:ByteArray)=Base64.getUrlEncoder().withoutPadding().encodeToString(b)
        private fun un64(s:String)=Base64.getUrlDecoder().decode(s)
        private fun hmac(k:ByteArray,d:ByteArray)=Mac.getInstance("HmacSHA256").run{init(SecretKeySpec(k,"HmacSHA256"));doFinal(d)}
        private fun hkdfExpand(prk:ByteArray,info:ByteArray,n:Int):ByteArray { val out=ByteArray(n);var prev=ByteArray(0);var off=0;var i=1;while(off<n){prev=hmac(prk,prev+info+byteArrayOf(i.toByte()));val c=minOf(prev.size,n-off);prev.copyInto(out,off,0,c);off+=c;i++};return out }
    }
}
