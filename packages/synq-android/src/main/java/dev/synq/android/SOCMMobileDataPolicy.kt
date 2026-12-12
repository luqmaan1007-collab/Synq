package dev.synq.android

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities

/**
 * In-app consent policy for SOCM use of the device's existing cellular connection.
 * Android's INTERNET permission is a normal install-time permission; this class
 * deliberately does not pretend Android exposes a separate runtime "mobile data" permission.
 */
public class SOCMMobileDataPolicy(context: Context) {
    public enum class Choice { ALWAYS, NEVER, THIS_TIME }
    public enum class Decision { ALLOW, DENY, ASK }

    private val app = context.applicationContext
    private val preferences = app.getSharedPreferences("synq_socm_network_consent", Context.MODE_PRIVATE)
    @Volatile private var allowThisSession = false

    public fun setChoice(choice: Choice) {
        when (choice) {
            Choice.ALWAYS -> { allowThisSession = false; preferences.edit().putString(KEY, "always").apply() }
            Choice.NEVER -> { allowThisSession = false; preferences.edit().putString(KEY, "never").apply() }
            Choice.THIS_TIME -> { allowThisSession = true; preferences.edit().remove(KEY).apply() }
        }
    }

    public fun decision(): Decision = when (preferences.getString(KEY, null)) {
        "always" -> Decision.ALLOW
        "never" -> Decision.DENY
        else -> if (allowThisSession || preferences.getString(KEY, null) == null) Decision.ALLOW else Decision.ASK
    }

    /** True only when the active default route is cellular; this does not prove peer reachability. */
    public fun isCellularRouteActive(): Boolean {
        val manager = app.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = manager.activeNetwork ?: return false
        val capabilities = manager.getNetworkCapabilities(network) ?: return false
        return capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
    }

    /** Call before starting a cellular SOCM operation; show the app's Always/No/Only this time UI on ASK. */
    public fun mayUseCellular(): Boolean = decision() == Decision.ALLOW

    private companion object { const val KEY = "cellular_choice" }
}
