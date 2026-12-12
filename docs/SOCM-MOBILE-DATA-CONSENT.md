# SOCM cellular-data consent

SOCM uses the device's existing network stack; it does not request a special operating-system permission called "mobile data".

## User choices

The SDK exposes an app-level consent policy with three choices:

- **Always**: persist permission for future SOCM cellular operations.
- **No**: persist denial; SOCM must not initiate cellular operations.
- **Only this time**: allow cellular use for the current app process/session. Ask again after the session ends.

The host app must present these choices when the policy returns `ASK`, and must check the policy before attempting cellular transport.

## Platform behavior

- Android already declares `INTERNET` and now declares `ACCESS_NETWORK_STATE` to inspect the active route. These are not a runtime mobile-data permission prompt. The consent UI is owned by the integrating app.
- iOS does not offer a general runtime prompt for cellular-data use. The SDK provides an app-level consent policy and Network.framework parameters that do not prohibit expensive/constrained paths.
- Browser clients cannot reliably identify or force cellular routing; browser behavior is controlled by the operating system and browser.

## Reachability and distance

SOCM's offline discovery is a local-network mechanism. A 15 km setting is a desired upper bound for a future proximity mode, not a guaranteed radio range. Actual reach depends on Wi-Fi/radio hardware, environment, obstacles, interference, and network topology. This SDK does not silently request GPS/location access to claim a measured 15 km distance.

Cellular-data consent does not itself implement a global peer directory, NAT traversal, or a reachable remote route. A peer ID is not a network route. The host app must not claim that cellular calling works globally until a direct, non-WebRTC transport and peer rendezvous strategy have been implemented and tested.
