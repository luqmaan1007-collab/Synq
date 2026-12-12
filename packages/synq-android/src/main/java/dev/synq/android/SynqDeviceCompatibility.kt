package dev.synq.android

import android.media.MediaCodecList
import android.media.MediaFormat
import android.media.AudioRecord
import android.media.AudioFormat
import android.media.MediaRecorder
import android.content.Context
import android.content.pm.PackageManager

/** Runtime capability probe. Call before inviting; never assume every Android handset has Opus/H.264 encoders. */
data class SynqDeviceProfile(val opusEncode:Boolean,val opusDecode:Boolean,val h264Encode:Boolean,val h264Decode:Boolean,val camera:Boolean,val microphone:Boolean,val maxVideoWidth:Int,val maxVideoHeight:Int) {
    val canVoice get() = opusEncode && opusDecode && microphone
    val canVideo get() = canVoice && h264Encode && h264Decode && camera
}
object SynqDeviceCompatibility {
    fun inspect(context:Context):SynqDeviceProfile {
        val list=MediaCodecList(MediaCodecList.REGULAR_CODECS)
        fun supports(mime:String,encoder:Boolean):Boolean = list.codecInfos.any { info ->
            if(info.isEncoder!=encoder) false else try { info.supportedTypes.any { it.equals(mime,true) } } catch(_:Throwable){false}
        }
        val camera=context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)
        val audio=try { AudioRecord.getMinBufferSize(48000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT)>0 } catch(_:Throwable){false}
        val encVideo = list.codecInfos.firstOrNull { it.isEncoder && it.supportedTypes.any { t -> t.equals(MediaFormat.MIMETYPE_VIDEO_AVC,true) } }
        val decVideo = list.codecInfos.firstOrNull { !it.isEncoder && it.supportedTypes.any { t -> t.equals(MediaFormat.MIMETYPE_VIDEO_AVC,true) } }
        fun maxSize(info:android.media.MediaCodecInfo?):Pair<Int,Int> = try { val caps=info?.getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_AVC)?.videoCapabilities; if(caps==null) 0 to 0 else caps.supportedWidths.upper to caps.supportedHeights.upper } catch(_:Throwable){0 to 0}
        val encSize=maxSize(encVideo); val decSize=maxSize(decVideo)
        return SynqDeviceProfile(supports("audio/opus",true),supports("audio/opus",false),encVideo!=null,decVideo!=null,camera,audio,minOf(encSize.first,decSize.first),minOf(encSize.second,decSize.second))
    }
}
