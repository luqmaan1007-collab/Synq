package dev.synq.android

import java.util.TreeMap
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** Bounded adaptive playout buffer. Use pop() from a 5–10 ms audio/video playout tick. */
class SynqAdaptiveJitterBuffer<T>(private val audio: Boolean, private val onLoss: (Long, Int) -> Unit = { _, _ -> }) {
    private data class Item<T>(val timestampMs: Long, val arrivalMs: Long, val value: T)
    private val items = TreeMap<Long, Item<T>>()
    private var expected: Long? = null; private var lastSeq: Long? = null; private var transit: Double? = null; private var played = false
    var jitterMs: Double = 0.0; private set
    var targetDelayMs: Long = if (audio) 60 else 90; private set
    @Synchronized fun offer(sequence: Long, timestampMs: Long, value: T, arrivalMs: Long = System.nanoTime()/1_000_000): Boolean {
        val seq = sequence and 0xffffffffL
        if (items.containsKey(seq)) return false
        val t = (arrivalMs - timestampMs).toDouble(); transit?.let { jitterMs += (abs(t-it)-jitterMs)/16.0 }; transit=t; lastSeq=seq
        targetDelayMs = (30 + jitterMs*4).toLong().coerceIn(if(audio)40 else 70, if(audio)180 else 260)
        if(items.size >= 128) items.pollFirstEntry()
        items[seq]=Item(timestampMs,arrivalMs,value); return true
    }
    @Synchronized fun pop(nowMs: Long = System.nanoTime()/1_000_000): T? {
        if (expected == null || !played) expected = items.firstKeyOrNull() ?: return null
        val want=expected!!; val item=items[want]
        if(item!=null) { if(nowMs-item.arrivalMs<targetDelayMs) return null; items.remove(want); expected=(want+1) and 0xffffffffL; played=true; return item.value }
        val first=items.firstEntry() ?: return null
        if(nowMs-first.value.arrivalMs<targetDelayMs) return null
        val gap=((first.key-want) and 0xffffffffL).toInt(); if(gap in 1..63) onLoss(want, gap)
        expected=first.key; return pop(nowMs)
    }
    private fun TreeMap<Long, Item<T>>.firstKeyOrNull(): Long? = if (isEmpty()) null else firstKey()
    @Synchronized fun reset(){items.clear();expected=null;lastSeq=null;transit=null;played=false;jitterMs=0.0;targetDelayMs=if(audio)60 else 90}
}

data class SynqQosDecision(val audioBitrate:Int,val videoBitrate:Int,val fps:Int,val width:Int,val height:Int,val requestKeyFrame:Boolean)
/** AIMD congestion controller; sample loss as 0..1 and queue/RTT in milliseconds. */
class SynqAdaptiveBitrate(private val minVideo:Int=120_000, private val maxVideo:Int=1_800_000) {
    private var bitrate=700_000.0; private var loss=0.0; private var rtt=0.0; private var queue=0.0; private var last=0L
    @Synchronized fun update(lossRate:Double,rttMs:Double,queueMs:Double,nowMs:Long=System.currentTimeMillis()):SynqQosDecision {
        loss += (lossRate.coerceIn(0.0,1.0)-loss)*.25; rtt += (rttMs.coerceIn(0.0,5000.0)-rtt)*.2; queue += (queueMs.coerceIn(0.0,5000.0)-queue)*.25
        val bad=loss>.04||rtt>350||queue>180; val good=loss<.01&&rtt<180&&queue<60
        if(nowMs-last>1500){if(bad){bitrate=max(minVideo.toDouble(),bitrate*.72);last=nowMs}else if(good){bitrate=min(maxVideo.toDouble(),bitrate+45000);last=nowMs}}
        val low=bitrate<300000; return SynqQosDecision(if(loss>.08)16000 else 24000,bitrate.toInt(),if(low)12 else if(bitrate<550000)18 else 24,if(low)320 else if(bitrate<550000)480 else 1280,if(low)180 else if(bitrate<550000)270 else 720,bad)
    }
}

/** Keeps only authenticated ciphertext for short selective retransmission windows. */
class SynqRetransmitCache(private val capacity:Int=256, private val maxAgeMs:Long=1500) {
    private data class Entry(val bytes:ByteArray,val at:Long)
    private val entries=LinkedHashMap<Long,Entry>()
    @Synchronized fun remember(sequence:Long,ciphertext:ByteArray,nowMs:Long=System.currentTimeMillis()) {
        entries[sequence and 0xffffffffL]=Entry(ciphertext.copyOf(),nowMs)
        expire(nowMs); while(entries.size>capacity) entries.remove(entries.keys.first())
    }
    @Synchronized fun get(sequence:Long,nowMs:Long=System.currentTimeMillis()):ByteArray? { expire(nowMs); return entries[sequence and 0xffffffffL]?.bytes?.copyOf() }
    @Synchronized fun clear(){entries.clear()}
    private fun expire(nowMs:Long){entries.entries.removeAll{nowMs-it.value.at>maxAgeMs}}
}
