package com.videoplay.app

import android.graphics.Color

data class AppPalette(val id: String, val bg: Int, val surface: Int, val text: Int, val accent: Int, val onAccent: Int, val dark: Boolean)

object ThemePalette {
    private val themes = mapOf(
        "terracotta" to AppPalette("terracotta", Color.parseColor("#F6F3EE"), Color.parseColor("#FFFEFB"), Color.parseColor("#292622"), Color.parseColor("#B6573B"), Color.parseColor("#FFFFFF"), false),
        "black-green" to AppPalette("black-green", Color.parseColor("#111715"), Color.parseColor("#1B2420"), Color.parseColor("#EEF1E9"), Color.parseColor("#B5F36B"), Color.parseColor("#18230E"), true),
        "coast" to AppPalette("coast", Color.parseColor("#F0F5FA"), Color.parseColor("#FFFFFF"), Color.parseColor("#203044"), Color.parseColor("#2766A1"), Color.parseColor("#FFFFFF"), false),
        "lavender" to AppPalette("lavender", Color.parseColor("#F6F2FA"), Color.parseColor("#FFFDFF"), Color.parseColor("#31263D"), Color.parseColor("#79539D"), Color.parseColor("#FFFFFF"), false),
        "rose" to AppPalette("rose", Color.parseColor("#FAF1F1"), Color.parseColor("#FFFCFC"), Color.parseColor("#3E292D"), Color.parseColor("#A84B64"), Color.parseColor("#FFFFFF"), false),
        "celadon" to AppPalette("celadon", Color.parseColor("#EFF5F0"), Color.parseColor("#FCFFFC"), Color.parseColor("#25382E"), Color.parseColor("#397559"), Color.parseColor("#FFFFFF"), false),
        "midnight" to AppPalette("midnight", Color.parseColor("#111827"), Color.parseColor("#1B263B"), Color.parseColor("#EDF2FC"), Color.parseColor("#9DBEFF"), Color.parseColor("#14223C"), true),
        "nebula" to AppPalette("nebula", Color.parseColor("#1C1628"), Color.parseColor("#2A203A"), Color.parseColor("#F5ECFF"), Color.parseColor("#D4B2FA"), Color.parseColor("#2D1845"), true),
        "cocoa" to AppPalette("cocoa", Color.parseColor("#211A17"), Color.parseColor("#302621"), Color.parseColor("#FBF0E3"), Color.parseColor("#EDB66C"), Color.parseColor("#34220C"), true),
        "glacier" to AppPalette("glacier", Color.parseColor("#151B20"), Color.parseColor("#202B32"), Color.parseColor("#EDF7FA"), Color.parseColor("#89D4E5"), Color.parseColor("#12323B"), true)
    )
    fun resolve(id: String): AppPalette = themes[id] ?: themes.getValue("terracotta")
}
