package dev.synq.android

import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong

/** Native TextMesh session: SGN-sealed messages, ACKs and bounded explicit retry. */
class TextMeshSOCMSession(
    private val adapter: VoidMeshSOCMAdapter,
    private val localPeerId: String,
    private val remotePeerId: String,
    sessionKey: ByteArray
) : AutoCloseable {
    private val key=sessionKey.copyOf()
    private val sequence=AtomicLong(1)
    private val pending=LinkedHashMap<String,ByteArray>()
    private val ackCache=LinkedHashMap<String,ByteArray>()
    private val processing=HashSet<String>()
    var onMessage: ((String,String)->Unit)? = null
    var onError: ((Throwable)->Unit)? = null
    init {
        require(key.size==32) { "TextMesh requires a 32-byte authenticated session key" }
        adapter.onBytes={ bytes -> runCatching { receive(bytes) }.onFailure { onError?.invoke(it) } }
    }
    @Synchronized fun sendText(text:String):String {
        check(key.size==32);require(text.isNotBlank()) { "TextMesh message cannot be empty" }
        require(pending.size<MAX_PENDING) { "TextMesh pending queue is full" }
        val id=UUID.randomUUID().toString()
        val clear=JSONObject().put("id",id).put("text",text).put("sentAt",System.currentTimeMillis()).toString().toByteArray(StandardCharsets.UTF_8)
        val sealed=SynqSGN.sealFrame(key,MESSAGE_CONTEXT,clear)
        val frame=VoidMeshFrameCodec.encode(VoidMeshFrame("message",sequence.getAndIncrement() and 0xffffffffL,localPeerId,remotePeerId,sealed))
        pending[id]=frame;adapter.send(frame);return id
    }
    @Synchronized fun retryPending():Int { var count=0;pending.values.forEach { adapter.send(it);count++ };return count }
    private fun receive(bytes:ByteArray) {
        val frame=VoidMeshFrameCodec.decode(bytes)
        if(frame.sender!=remotePeerId||frame.recipient!=localPeerId)return
        when(frame.type) {
            "ack" -> {
                val value=JSONObject(String(SynqSGN.openFrame(key,MESSAGE_CONTEXT,frame.payload),StandardCharsets.UTF_8))
                val id=value.optString("id");if(id.isNotEmpty())synchronized(this){pending.remove(id)}
            }
            "message" -> {
                val value=JSONObject(String(SynqSGN.openFrame(key,MESSAGE_CONTEXT,frame.payload),StandardCharsets.UTF_8))
                val id=value.getString("id");val text=value.getString("text")
                val cached=synchronized(this){ackCache[id]?.copyOf()}
                if(cached!=null){adapter.send(cached);return}
                if(!synchronized(this){processing.add(id)})return
                try {
                    onMessage?.invoke(text,id)
                    val ack=SynqSGN.sealFrame(key,MESSAGE_CONTEXT,JSONObject().put("id",id).toString().toByteArray(StandardCharsets.UTF_8))
                    val ackFrame=VoidMeshFrameCodec.encode(VoidMeshFrame("ack",sequence.getAndIncrement() and 0xffffffffL,localPeerId,remotePeerId,ack))
                    synchronized(this){ackCache[id]=ackFrame;while(ackCache.size>512)ackCache.remove(ackCache.keys.first())}
                    adapter.send(ackFrame)
                } finally { synchronized(this){processing.remove(id)} }
            }
        }
    }
    @Synchronized override fun close(){adapter.close();pending.clear();ackCache.clear();processing.clear();key.fill(0);onMessage=null;onError=null}
    companion object {
        private const val MAX_PENDING=128
        private const val MESSAGE_CONTEXT="00000000-0000-4000-8000-000000000001"
    }
}
