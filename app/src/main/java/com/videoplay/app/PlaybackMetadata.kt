package com.videoplay.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.media3.common.MediaMetadata
import java.io.ByteArrayOutputStream

/** The same metadata is used for new queues and queues restored after restart. */
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
internal object PlaybackMetadata {
    private var fallbackArtwork: ByteArray? = null

    fun create(context: Context, name: String): MediaMetadata = MediaMetadata.Builder()
        .setTitle(name.ifBlank { context.getString(R.string.playback_unknown_title) })
        .setArtist(context.getString(R.string.playback_source))
        .setArtworkData(artwork(context), MediaMetadata.PICTURE_TYPE_FRONT_COVER)
        .build()

    @Synchronized
    private fun artwork(context: Context): ByteArray {
        fallbackArtwork?.let { return it }
        // Decode the bundled vector once into PNG, which both legacy notifications
        // and Android's media session artwork loaders can consume offline.
        val bitmap = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888)
        val drawable = requireNotNull(context.getDrawable(R.drawable.ic_media_artwork))
        drawable.setBounds(0, 0, bitmap.width, bitmap.height)
        drawable.draw(Canvas(bitmap))
        val bytes = ByteArrayOutputStream().use { output ->
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)
            output.toByteArray()
        }
        bitmap.recycle()
        fallbackArtwork = bytes
        return bytes
    }
}
