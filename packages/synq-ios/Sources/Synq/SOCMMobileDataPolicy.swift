import Foundation
import Network

/// App-level consent for SOCM to use the device's existing cellular route.
/// iOS does not provide a general-purpose runtime permission dialog specifically for mobile data.
public final class SOCMMobileDataPolicy {
    public enum Choice { case always, never, thisTime }
    public enum Decision { case allow, deny, ask }

    private let defaults: UserDefaults
    private let key = "dev.synq.socm.cellularConsent"
    private var allowThisSession = false

    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    public func setChoice(_ choice: Choice) {
        switch choice {
        case .always:
            allowThisSession = false
            defaults.set("always", forKey: key)
        case .never:
            allowThisSession = false
            defaults.set("never", forKey: key)
        case .thisTime:
            allowThisSession = true
            defaults.removeObject(forKey: key)
        }
    }

    public var decision: Decision {
        switch defaults.string(forKey: key) {
        case "always": return .allow
        case "never": return .deny
        default: return allowThisSession || defaults.object(forKey: key) == nil ? .allow : .ask
        }
    }

    /// Configure SOCM's Network.framework connection parameters to permit cellular paths.
    /// The caller must still check consent before creating a connection.
    public func makeTCPParameters() -> NWParameters {
        let parameters = NWParameters.tcp
        parameters.prohibitExpensivePaths = false
        parameters.prohibitConstrainedPaths = false
        return parameters
    }
}
