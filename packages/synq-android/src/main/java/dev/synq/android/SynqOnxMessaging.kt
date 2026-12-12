package dev.synq.android

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** ONX/1 store-and-forward messaging. Wire envelopes are shared with iOS and web. */
class SynqOnxMessaging(private val baseUrl: String, private val deviceId: String, private val token: String) {
    private fun request(path: String, method: String, body: JSONObject? = null): String {
        val c = URL(baseUrl.trimEnd('/') + path).openConnection() as HttpURLConnection
        c.requestMethod = method; c.connectTimeout = 10000; c.readTimeout = 15000
        c.setRequestProperty("X-Synq-Device", deviceId); c.setRequestProperty("Authorization", "Bearer $token")
        if (body != null) { c.doOutput = true; c.setRequestProperty("Content-Type", "application/json"); c.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) } }
        val code = c.responseCode
        val stream = if (code in 200..299) c.inputStream else c.errorStream
        val result = stream?.bufferedReader()?.use { it.readText() } ?: ""
        c.disconnect(); if (code !in 200..299) throw IllegalStateException("ONX request failed: HTTP $code $result")
        return result
    }
    fun sendMessage(to: String, text: String, ttlMs: Long = 7L * 24 * 60 * 60 * 1000): String {
        require(to.isNotBlank() && text.isNotBlank())
        val now = System.currentTimeMillis(); val id = java.util.UUID.randomUUID().toString()
        val packet = JSONObject().put("v", 1).put("id", id).put("from", deviceId).put("to", to).put("kind", "message")
            .put("createdAt", now).put("expiresAt", now + ttlMs).put("hops", 0).put("maxHops", 12)
            .put("payload", JSONObject().put("text", text))
        request("/v1/message", "POST", packet); return id
    }
    fun sendEncryptedMessage(to: String, text: String, sessionKey: ByteArray, conversationId: String): String {
        require(to.isNotBlank() && text.isNotBlank() && sessionKey.size == 32)
        val frame = SynqSGN.sealFrame(sessionKey, conversationId, text.toByteArray(Charsets.UTF_8))
        val encoded = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(frame)
        val now = System.currentTimeMillis(); val id = java.util.UUID.randomUUID().toString()
        val packet = JSONObject().put("v", 1).put("id", id).put("from", deviceId).put("to", to).put("kind", "message")
            .put("createdAt", now).put("expiresAt", now + 7L * 24 * 60 * 60 * 1000).put("hops", 0).put("maxHops", 12)
            .put("payload", JSONObject().put("encryption", "SGN/1").put("conversationId", conversationId).put("frame", encoded))
        request("/v1/message", "POST", packet); return id
    }

    fun decryptMessage(frameBase64Url: String, sessionKey: ByteArray, conversationId: String): String {
        val frame = java.util.Base64.getUrlDecoder().decode(frameBase64Url)
        return String(SynqSGN.openFrame(sessionKey, conversationId, frame), Charsets.UTF_8)
    }

    fun inviteCall(to: String, callId: String = java.util.UUID.randomUUID().toString()): String {
        require(to.isNotBlank())
        val now = System.currentTimeMillis(); val id = java.util.UUID.randomUUID().toString()
        val packet = JSONObject().put("v", 1).put("id", id).put("from", deviceId).put("to", to).put("kind", "call-invite")
            .put("createdAt", now).put("expiresAt", now + 60_000).put("hops", 0).put("maxHops", 12)
            .put("payload", JSONObject().put("callId", callId).put("codec", "opus-48khz-mono+h264-avc-sgn2").put("mode", "realtime"))
        request("/v1/message", "POST", packet); return callId
    }
    fun sendMediaFeedback(to:String, callId:String, stream:String, firstMissing:Long, count:Int, action:String) {
        require(to.isNotBlank() && callId.isNotBlank() && stream in setOf("audio","video") && count in 1..64 && action in setOf("nack","pli"))
        val now=System.currentTimeMillis(); val packet=JSONObject().put("v",1).put("id",java.util.UUID.randomUUID().toString())
            .put("from",deviceId).put("to",to).put("kind","media-feedback").put("createdAt",now).put("expiresAt",now+5000)
            .put("hops",0).put("maxHops",4).put("payload",JSONObject().put("callId",callId).put("stream",stream).put("firstMissing",firstMissing.toString()).put("count",count.toString()).put("action",action))
        request("/v1/message","POST",packet)
    }

    fun pollOnce(): List<JSONObject> {
        val a = JSONArray(request("/v1/poll", "GET")); return (0 until a.length()).map { a.getJSONObject(it) }
    }
    /** Dispatch authenticated ONX media-feedback envelopes to the matching active call. Returns unhandled envelopes. */
    fun dispatchMediaFeedback(envelopes: List<JSONObject>, activeCalls: Collection<SynqCallSession>): List<JSONObject> {
        val remaining = mutableListOf<JSONObject>()
        for (envelope in envelopes) {
            if (envelope.optString("kind") != "media-feedback" || envelope.optString("to") != deviceId) { remaining += envelope; continue }
            val payload = envelope.optJSONObject("payload")
            val callId = payload?.optString("callId").orEmpty()
            val call = activeCalls.firstOrNull { it.matchesFeedbackPeer(envelope.optString("from"), callId) }
            val stream = payload?.optString("stream").orEmpty(); val action = payload?.optString("action").orEmpty()
            val first = payload?.optString("firstMissing")?.toLongOrNull()
            val count = payload?.optInt("count", 0) ?: 0
            if (call == null || stream !in setOf("audio", "video") || first == null || count !in 1..64 || action !in setOf("nack", "pli")) { remaining += envelope; continue }
            call.handleMediaFeedback(stream, first, action, count)
        }
        return remaining
    }
    /** Poll, dispatch feedback before returning application messages, and acknowledge only handled feedback. */
    fun pollAndDispatchMediaFeedback(activeCalls: Collection<SynqCallSession>): List<JSONObject> {
        val polled = pollOnce(); val remaining = dispatchMediaFeedback(polled, activeCalls)
        val handledIds = polled.filter { it.optString("kind") == "media-feedback" && it !in remaining }.map { it.optString("id") }.filter { it.isNotBlank() }
        acknowledge(handledIds); return remaining
    }
    fun acknowledge(ids: List<String>) {
        if (ids.isEmpty()) return
        request("/v1/ack", "POST", JSONObject().put("ids", JSONArray(ids)))
    }
    data class AttachmentRef(val attachmentId:String,val name:String,val mime:String,val size:Long,val fileNonce:String,val wrappedKey:String,val wrapNonce:String)

    /** Client-side AES-GCM file encryption; ONX storage receives ciphertext only. */
    fun sendEncryptedAttachment(to:String,name:String,mime:String,bytes:ByteArray,sessionKey:ByteArray,conversationId:String):AttachmentRef {
        require(to.isNotBlank() && bytes.isNotEmpty() && bytes.size <= 20*1024*1024 && sessionKey.size==32)
        val id=java.util.UUID.randomUUID().toString().lowercase()
        val random=java.security.SecureRandom(); val fileKey=ByteArray(32).also(random::nextBytes)
        val fileNonce=ByteArray(12).also(random::nextBytes); val wrapNonce=ByteArray(12).also(random::nextBytes)
        val aad="$id|$name|$mime|${bytes.size}".toByteArray(Charsets.UTF_8)
        fun encrypt(key:ByteArray,nonce:ByteArray,aadBytes:ByteArray,input:ByteArray):ByteArray {
            val c=javax.crypto.Cipher.getInstance("AES/GCM/NoPadding")
            c.init(javax.crypto.Cipher.ENCRYPT_MODE,javax.crypto.spec.SecretKeySpec(key,"AES"),javax.crypto.spec.GCMParameterSpec(128,nonce))
            c.updateAAD(aadBytes); return c.doFinal(input)
        }
        val ciphertext=encrypt(fileKey,fileNonce,aad,bytes)
        val wrapped=encrypt(sessionKey,wrapNonce,id.toByteArray(Charsets.UTF_8),fileKey)
        val url=URL(baseUrl.trimEnd('/')+"/v1/attachments/$id").openConnection() as HttpURLConnection
        url.requestMethod="PUT";url.connectTimeout=15000;url.readTimeout=30000;url.doOutput=true
        url.setRequestProperty("X-Synq-Device",deviceId);url.setRequestProperty("Authorization","Bearer $token")
        url.setRequestProperty("X-Synq-Recipient",to);url.setRequestProperty("Content-Type","application/octet-stream")
        url.outputStream.use{it.write(ciphertext)}
        val status=url.responseCode;url.disconnect();if(status !in 200..299)throw IllegalStateException("Attachment upload failed: HTTP $status")
        val enc=java.util.Base64.getUrlEncoder().withoutPadding()
        val payload=JSONObject().put("encryption","SGN/1-AES256GCM").put("attachmentId",id).put("name",name)
            .put("mime",mime).put("size",bytes.size.toString()).put("fileNonce",enc.encodeToString(fileNonce))
            .put("wrappedKey",enc.encodeToString(wrapped)).put("wrapNonce",enc.encodeToString(wrapNonce)).put("conversationId",conversationId)
        val now=System.currentTimeMillis();val packet=JSONObject().put("v",1).put("id",java.util.UUID.randomUUID().toString())
            .put("from",deviceId).put("to",to).put("kind","attachment").put("createdAt",now)
            .put("expiresAt",now+7L*24*60*60*1000).put("hops",0).put("maxHops",12).put("payload",payload)
        request("/v1/message","POST",packet)
        fileKey.fill(0)
        return AttachmentRef(id,name,mime,bytes.size.toLong(),enc.encodeToString(fileNonce),enc.encodeToString(wrapped),enc.encodeToString(wrapNonce))
    }

    /** Downloads an opaque blob and decrypts it locally using the SGN conversation key. */
    fun openEncryptedAttachment(message:JSONObject,sessionKey:ByteArray):ByteArray {
        require(sessionKey.size==32)
        val p=message.optJSONObject("payload") ?: throw IllegalArgumentException("Missing attachment payload")
        require(p.optString("encryption")=="SGN/1-AES256GCM")
        val id=p.getString("attachmentId");val name=p.getString("name");val mime=p.getString("mime");val size=p.getLong("size")
        require(size in 1..(20L*1024*1024))
        val c=URL(baseUrl.trimEnd('/')+"/v1/attachments/$id").openConnection() as HttpURLConnection
        c.setRequestProperty("X-Synq-Device",deviceId);c.setRequestProperty("Authorization","Bearer $token")
        val status=c.responseCode;if(status !in 200..299)throw IllegalStateException("Attachment download failed: HTTP $status")
        val encrypted=c.inputStream.use{it.readBytes()};c.disconnect()
        val dec=java.util.Base64.getUrlDecoder()
        fun decrypt(key:ByteArray,nonce:ByteArray,aad:ByteArray,input:ByteArray):ByteArray {
            val cipher=javax.crypto.Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(javax.crypto.Cipher.DECRYPT_MODE,javax.crypto.spec.SecretKeySpec(key,"AES"),javax.crypto.spec.GCMParameterSpec(128,nonce))
            cipher.updateAAD(aad);return cipher.doFinal(input)
        }
        val fileKey=decrypt(sessionKey,dec.decode(p.getString("wrapNonce")),id.toByteArray(Charsets.UTF_8),dec.decode(p.getString("wrappedKey")))
        val aad="$id|$name|$mime|$size".toByteArray(Charsets.UTF_8)
        val plain=decrypt(fileKey,dec.decode(p.getString("fileNonce")),aad,encrypted)
        fileKey.fill(0);require(plain.size.toLong()==size);return plain
    }

}
