package dev.synq.android

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.AudioManager
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.content.Context
import android.media.AudioManager.OnAudioFocusChangeListener
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/** Native PCM audio engine. Encoded frames are passed to the caller's SGN session transport. */
class SynqSNC(private val context: Context, private val onFrame: (ByteArray)->Unit) {
    private val running=AtomicBoolean(false); private var recorder:AudioRecord?=null; private var player:AudioTrack?=null; private var worker:Thread?=null
    private val rate=48000; private val frameSamples=960
    fun start(){ if(!running.compareAndSet(false,true))return
        val minIn=AudioRecord.getMinBufferSize(rate,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT)
        val minOut=AudioTrack.getMinBufferSize(rate,AudioFormat.CHANNEL_OUT_MONO,AudioFormat.ENCODING_PCM_16BIT)
        recorder=AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION,rate,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,maxOf(minIn,frameSamples*2*4))
        player=AudioTrack(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build(),AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),maxOf(minOut,frameSamples*2*4),AudioTrack.MODE_STREAM,AudioManager.AUDIO_SESSION_ID_GENERATE)
        recorder!!.startRecording(); player!!.play()
        worker=thread(name="synq-snc-capture") { val frame=ByteArray(frameSamples*2); var offset=0; while(running.get()){val n=recorder?.read(frame,offset,frame.size-offset)?:0;if(n>0){offset+=n;if(offset==frame.size){onFrame(frame.copyOf());offset=0}}} }
    }
    /** Feed authenticated/decrypted PCM frames received from the SGN/ONX voice route. */
    fun playFrame(pcm:ByteArray){if(running.get())player?.write(pcm,0,pcm.size,AudioTrack.WRITE_BLOCKING)}
    fun stop(){running.set(false);worker?.join(500);worker=null;try{recorder?.stop()}catch(_:Exception){};recorder?.release();recorder=null;player?.pause();player?.flush();player?.release();player=null}
}
