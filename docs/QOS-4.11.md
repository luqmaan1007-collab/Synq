# Synq QoS

Synq QoS provides bounded jitter buffering, packet-loss feedback, selective retransmission and adaptive media bitrate.

## Feedback path

- Web, Android and iOS media sessions report missing audio/video frame ranges.
- The active VideoMesh/native call transport sends feedback over the authenticated direct VoidMesh link.
- NACK requests retransmission of recently cached ciphertext fragments; PLI requests a new H.264 keyframe.
- Feedback handlers validate the peer identity, active call ID, stream, action and count before applying changes.

There is no background polling loop. Feedback is carried by the active direct transport. If the peer link is disconnected, feedback cannot be delivered until a link is available.

## Adaptation

The adaptive controller considers measured RTT, loss and send-queue delay. It reduces video bitrate, resolution and frame rate under congestion, and requests keyframes when needed. Audio receives priority over video.

## Bounds

Jitter buffers, retransmission caches, fragment assemblers and send queues are bounded. Retransmission caches store ciphertext only and expire quickly. Platform codec reconfiguration is advisory where the OS does not permit immediate resolution or frame-rate changes.
