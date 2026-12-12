import Foundation
import Network

/// Optional app preference for SOCM cellular use.
/// iOS has no general-purpose runtime permission dialog specifically for mobile data.
/// By default Synq may use cellular; .never is an app-level opt-out.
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
        case "never": return .deny
        case "always": return .allow
        default: return .allow
        }
    }

    /// Permit expensive/constrained paths and select cellular specifically.
    public func makeCellularTCPParameters() -> NWParameters {
        let parameters = NWParameters.tcp
        parameters.requiredInterfaceType = .cellular
        parameters.prohibitExpensivePaths = false
        parameters.prohibitConstrainedPaths = false
        return parameters
    }
}
