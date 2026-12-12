package dev.synq.android

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities

/**
 * Optional app preference for SOCM cellular use.
 * Android has no separate runtime permission dialog for mobile data. INTERNET and
 * CHANGE_NETWORK_STATE are normal manifest permissions. By default Synq may use
 * cellular when Android reports it available; NEVER is an app-level opt-out.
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
        "never" -> Decision.DENY
        "always" -> Decision.ALLOW
        else -> if (allowThisSession) Decision.ALLOW else Decision.ALLOW
    }

    /** Whether any cellular internet network is currently available, not whether a peer is reachable. */
    public fun isCellularNetworkAvailable(): Boolean {
        val manager = app.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        return manager.allNetworks.any { network ->
            val capabilities = manager.getNetworkCapabilities(network)
            capabilities != null &&
                capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) &&
                capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        }
    }

    /** Default behavior is automatic cellular use; the app can persist a NEVER choice. */
    public fun mayUseCellular(): Boolean = decision() == Decision.ALLOW

    private companion object { const val KEY = "cellular_choice" }
}
