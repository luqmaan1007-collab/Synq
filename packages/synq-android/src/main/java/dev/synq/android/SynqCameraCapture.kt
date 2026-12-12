package dev.synq.android

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface

/** Front-camera YUV_420_888 capture adapter. Converts camera planes to I420 for SynqH264Codec. */
class SynqCameraCapture(private val context: Context, private val width: Int, private val height: Int, private val targetFps: Int = 24,
                        private val onI420: (ByteArray, Long) -> Unit) {
    private var thread: HandlerThread? = null; private var handler: Handler? = null
    private var camera: CameraDevice? = null; private var session: CameraCaptureSession? = null; private var reader: ImageReader? = null
    @Volatile private var running = false
    @Volatile private var lastDeliveredNs = 0L
    fun start() {
        check(context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) { "Camera permission is required" }
        if (running) return
        thread = HandlerThread("synq-camera").also { it.start() }; handler = Handler(thread!!.looper)
        val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val id = manager.cameraIdList.firstOrNull { manager.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT }
            ?: manager.cameraIdList.firstOrNull() ?: error("No camera available")
        reader = ImageReader.newInstance(width, height, ImageFormat.YUV_420_888, 3).also { it.setOnImageAvailableListener({ source ->
            val image = source.acquireLatestImage() ?: return@setOnImageAvailableListener
            try {
                val intervalNs = 1_000_000_000L / targetFps.coerceIn(10, 30)
                if (image.timestamp - lastDeliveredNs >= intervalNs) { lastDeliveredNs = image.timestamp; val bytes = toI420(image); onI420(bytes, image.timestamp / 1000L) }
            } finally { image.close() }
        }, handler) }
        manager.openCamera(id, object : CameraDevice.StateCallback() {
            override fun onOpened(device: CameraDevice) { camera = device; createSession(device, manager, id) }
            override fun onDisconnected(device: CameraDevice) { device.close(); camera = null; stop() }
            override fun onError(device: CameraDevice, error: Int) { device.close(); camera = null; stop() }
        }, handler)
        running = true
    }
    private fun createSession(device: CameraDevice, manager: CameraManager, cameraId: String) {
        val surface: Surface = reader!!.surface
        device.createCaptureSession(listOf(surface), object : CameraCaptureSession.StateCallback() {
            override fun onConfigured(value: CameraCaptureSession) {
                session = value
                val characteristics = manager.getCameraCharacteristics(cameraId)
                val ranges: Array<android.util.Range<Int>> =
                    characteristics.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES) ?: emptyArray()
                val selected: android.util.Range<Int> = ranges.minByOrNull { range: android.util.Range<Int> ->
                    kotlin.math.abs(range.lower - targetFps) + kotlin.math.abs(range.upper - targetFps)
                } ?: android.util.Range(15, 30)
                val request = device.createCaptureRequest(CameraDevice.TEMPLATE_RECORD).apply { addTarget(surface); set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO); set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, selected) }.build()
                value.setRepeatingRequest(request, null, handler)
            }
            override fun onConfigureFailed(value: CameraCaptureSession) { stop() }
        }, handler)
    }
    private fun toI420(image: Image): ByteArray {
        val w = image.width; val h = image.height; val out = ByteArray(w * h * 3 / 2); var offset = 0
        fun copyPlane(plane: Image.Plane, pw: Int, ph: Int) {
            val buffer = plane.buffer; val rowStride = plane.rowStride; val pixelStride = plane.pixelStride; val row = ByteArray(rowStride)
            for (y in 0 until ph) { val length = minOf(rowStride, buffer.remaining()); buffer.get(row, 0, length); for (x in 0 until pw) { val idx = x * pixelStride; if (idx < length && offset < out.size) out[offset++] = row[idx] } }
        }
        copyPlane(image.planes[0], w, h); copyPlane(image.planes[1], w / 2, h / 2); copyPlane(image.planes[2], w / 2, h / 2)
        return out
    }
    fun stop() { running = false; try { session?.stopRepeating() } catch (_: Exception) {}; session?.close(); session = null; camera?.close(); camera = null; reader?.close(); reader = null; thread?.quitSafely(); thread = null; handler = null }
}
