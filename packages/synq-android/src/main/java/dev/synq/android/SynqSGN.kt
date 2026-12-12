package dev.synq.android

import java.nio.ByteBuffer
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import java.util.Base64

/** X25519 + HKDF-SHA256 + AES-256-GCM primitives matching Synq's WebCrypto SGN/1 profile. */
class SynqSGN private constructor(private val agreement: KeyPair) {
    val agreementPublicKey: String
        get() = Base64.getUrlEncoder().withoutPadding().encodeToString(agreement.public.encoded.takeLast(32).toByteArray())

    fun deriveSessionKey(remotePublicKey: String, context: String = "synq-sgn-v1"): ByteArray {
        val raw = Base64.getUrlDecoder().decode(remotePublicKey)
        require(raw.size == 32) { "X25519 public key must be 32 bytes" }
        val prefix = byteArrayOf(0x30,0x2a,0x30,0x05,0x06,0x03,0x2b,0x65,0x6e,0x03,0x21,0x00)
        val remote = KeyFactory.getInstance("X25519").generatePublic(X509EncodedKeySpec(prefix + raw))
        val ka = KeyAgreement.getInstance("X25519"); ka.init(agreement.private); ka.doPhase(remote, true)
        val shared = ka.generateSecret()
        val prk = hmac(context.toByteArray(Charsets.UTF_8), shared)
        return hkdfExpand(prk, "Synq SGN session".toByteArray(Charsets.UTF_8), 32)
    }

    companion object {
        fun create(): SynqSGN = SynqSGN(KeyPairGenerator.getInstance("X25519").generateKeyPair())
        fun sealFrame(key: ByteArray, callId: String, plaintext: ByteArray): ByteArray {
            require(key.size == 32)
            val nonce = ByteArray(12).also { java.security.SecureRandom().nextBytes(it) }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key,"AES"), GCMParameterSpec(128,nonce))
            cipher.updateAAD(uuidBytes(callId))
            return nonce + cipher.doFinal(plaintext)
        }
        fun openFrame(key: ByteArray, callId: String, frame: ByteArray): ByteArray {
            require(key.size == 32 && frame.size >= 28)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key,"AES"), GCMParameterSpec(128,frame.copyOfRange(0,12)))
            cipher.updateAAD(uuidBytes(callId))
            return cipher.doFinal(frame.copyOfRange(12,frame.size))
        }
        private fun uuidBytes(id: String): ByteArray {
            val h=id.replace("-",""); require(h.matches(Regex("[0-9a-fA-F]{32}")))
            return ByteArray(16) { i -> h.substring(i*2,i*2+2).toInt(16).toByte() }
        }
        private fun hmac(key: ByteArray, data: ByteArray): ByteArray = Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(key,"HmacSHA256")); doFinal(data) }
        private fun hkdfExpand(prk: ByteArray, info: ByteArray, length: Int): ByteArray {
            val out=ByteArray(length); var previous=ByteArray(0); var offset=0; var counter=1
            while(offset<length){ previous=hmac(prk,previous+info+byteArrayOf(counter.toByte())); val n=minOf(previous.size,length-offset); previous.copyInto(out,offset,0,n); offset+=n; counter++ }
            return out
        }
    }
}

