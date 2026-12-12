# SOCM cellular-data consent

SOCM uses the device's existing network stack; it does not request a special operating-system permission called "mobile data".

## User choices

The SDK exposes an app-level consent policy with three choices:

- **Always**: persist permission for future SOCM cellular operations.
- **No**: persist denial; SOCM must not initiate cellular operations.
- **Only this time**: allow cellular use for the current app process/session. Ask again after the session ends.

The current native policy defaults to allowing the OS cellular route when no preference has been saved. The host app may still expose these three choices; `No` persists denial, `Always` persists approval, and `Only this time` approves for the current process/session. Check the policy before opening a cellular transport.

## Platform behavior

- Android already declares `INTERNET` and now declares `ACCESS_NETWORK_STATE` to inspect the active route. These are not a runtime mobile-data permission prompt. The library uses the cellular route automatically by default; the integrating app can expose its own Always / No / Only this time control.
- iOS does not offer a general runtime prompt for cellular-data use. The SDK provides an app-level choice policy and a direct cellular TCP path. There is no separate OS prompt; when no preference is saved, the library uses cellular automatically if enabled and a reachable peer endpoint is supplied.
- Browser clients cannot reliably identify or force cellular routing; browser behavior is controlled by the operating system and browser.

## Reachability and distance

SOCM's offline discovery is a local-network mechanism. A 15 km setting is a desired upper bound for a future proximity mode, not a guaranteed radio range. Actual reach depends on Wi-Fi/radio hardware, environment, obstacles, interference, and network topology. The native proximity helpers request/check location access explicitly and fail closed when a fresh location is unavailable. See `SOCM-PROXIMITY-CELLULAR-STATUS.md`.

Cellular-data consent does not itself implement a global peer directory, NAT traversal, or a reachable remote route. A peer ID is not a network route. The host app must not claim that cellular calling works globally until a direct, non-WebRTC transport and peer rendezvous strategy have been implemented and tested.
