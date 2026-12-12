import Foundation
import Network

/// Direct cellular TCP connection to a peer endpoint already known to the app.
/// No relay, rendezvous server, WebRTC, STUN or TURN is provided by this class.
public final class SOCMCellularTransport {
    public enum TransportError: Error { case consentRequired, cellularDenied, alreadyConnected, invalidEndpoint }
    private let policy: SOCMMobileDataPolicy
    private let queue = DispatchQueue(label: "dev.synq.socm.cellular")
    private var connection: NWConnection?

    public var onReady: (() -> Void)?
    public var onState: ((NWConnection.State) -> Void)?
    public var onError: ((Error) -> Void)?

    public init(policy: SOCMMobileDataPolicy) { self.policy = policy }

    public func connect(host: String, port: UInt16) throws {
        switch policy.decision {
        case .allow: break
        case .deny: throw TransportError.cellularDenied
        case .ask: throw TransportError.consentRequired
        }
        guard connection == nil else { throw TransportError.alreadyConnected }
        guard !host.isEmpty, port > 0, let nwPort = NWEndpoint.Port(rawValue: port) else { throw TransportError.invalidEndpoint }
        let parameters = policy.makeTCPParameters()
        parameters.requiredInterfaceType = .cellular
        let endpoint = NWEndpoint.hostPort(host: NWEndpoint.Host(host), port: nwPort)
        let connection = NWConnection(to: endpoint, using: parameters)
        connection.stateUpdateHandler = { [weak self] state in
            self?.onState?(state)
            switch state {
            case .ready: self?.onReady?()
            case .failed(let error): self?.onError?(error)
            default: break
            }
        }
        self.connection = connection
        connection.start(queue: queue)
    }

    public func send(_ data: Data) {
        guard let connection else { onError?(TransportError.alreadyConnected); return }
        connection.send(content: data, completion: .contentProcessed { [weak self] error in
            if let error { self?.onError?(error) }
        })
    }

    public func receive(maximumLength: Int = 65_536, completion: @escaping (Data?, Error?) -> Void) {
        connection?.receive(minimumIncompleteLength: 1, maximumLength: maximumLength) { data, _, _, error in
            completion(data, error)
        }
    }

    public func close() {
        connection?.cancel()
        connection = nil
    }
}
