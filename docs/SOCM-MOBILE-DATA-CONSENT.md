# SOCM cellular-data behavior

SOCM uses the device's existing cellular network when the host operating system reports it available and mobile data is enabled. It does not require or request a special operating-system permission called "mobile data".

## Platform behavior

- **Android:** the library declares `INTERNET`, `ACCESS_NETWORK_STATE`, and `CHANGE_NETWORK_STATE`. It requests an available cellular `Network` and creates outbound sockets through that network's socket factory. These are manifest permissions, not a runtime mobile-data permission dialog.
- **iOS:** the library uses Network.framework with the cellular interface selected and allows expensive/constrained paths. iOS has no general-purpose runtime prompt for mobile-data use.
- **Web:** browsers do not expose arbitrary TCP sockets or a reliable API to force cellular routing. The native cellular transport is not available in a normal browser.

The default policy is automatic cellular use. An integrating app can pass an `allowCellular` closure to the native transport and can use `SOCMMobileDataPolicy` to persist a local opt-out (`NEVER`). No prompt is displayed by the library.

If mobile data is disabled or no cellular internet network is available, the transport reports an error. It does not silently claim a cellular connection exists.

## Remote reachability

Cellular permission and cellular network availability do not guarantee that another device is reachable. The peer must provide a reachable IP address/hostname and TCP port. Carrier-grade NAT and inbound firewall policies can block direct connections. No global peer discovery, NAT traversal or relay is included.

## Offline proximity

The 15 km offline policy has coordinate-distance measurement helpers in Kotlin, Swift and TypeScript. The host app must obtain location with its own permission flow and pass both peer coordinates to the helper. The SDK does not silently request GPS access. The helper does not guarantee radio range or automatically enforce a limit unless the app calls it before an offline call.
