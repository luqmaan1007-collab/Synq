import Foundation

/// Adaptive jitter buffer with bounded memory, duplicate/late rejection and loss notification.
public final class SynqAdaptiveJitterBuffer<T> {
    private struct Item { let timestampMs: Double; let arrivalMs: Double; let value: T }
    private let lock = NSLock(); private var items: [UInt32: Item] = [:]; private var expected: UInt32?; private var lastSeq: UInt32?; private var transit: Double?; private var played = false
    private let audio: Bool; private var onLoss: (UInt32, Int) -> Void
    public private(set) var jitterMs: Double = 0; public private(set) var targetDelayMs: Double
    public init(audio: Bool, onLoss: @escaping (UInt32, Int) -> Void = { _, _ in }) { self.audio=audio; self.onLoss=onLoss; self.targetDelayMs=audio ? 60 : 90 }
    public func setOnLoss(_ handler: @escaping (UInt32, Int) -> Void) { lock.lock(); defer { lock.unlock() }; onLoss=handler }
    @discardableResult public func offer(sequence: UInt32, timestampMs: Double, value: T, arrivalMs: Double = ProcessInfo.processInfo.systemUptime * 1000) -> Bool {
        lock.lock(); defer { lock.unlock() }
        if items[sequence] != nil { return false }
        let t=arrivalMs-timestampMs; if let old=transit { jitterMs += (abs(t-old)-jitterMs)/16 }; transit=t; lastSeq=sequence
        targetDelayMs=min(audio ? 180 : 260,max(audio ? 40 : 70,30+jitterMs*4))
        if items.count >= 128, let oldest=items.min(by:{$0.value.arrivalMs < $1.value.arrivalMs})?.key { items.removeValue(forKey: oldest) }
        items[sequence]=Item(timestampMs:timestampMs,arrivalMs:arrivalMs,value:value); return true
    }
    public func pop(nowMs: Double = ProcessInfo.processInfo.systemUptime * 1000) -> T? {
        lock.lock(); defer { lock.unlock() }
        if expected == nil || !played { expected = items.keys.min(by: { Int32(bitPattern: $0 &- $1) < 0 }) }
        guard let want=expected else { return nil }
        if let item=items[want] { guard nowMs-item.arrivalMs >= targetDelayMs else { return nil }; items.removeValue(forKey:want); expected=want &+ 1; played=true; return item.value }
        guard let next=items.keys.min(by:{ Int32(bitPattern:$0 &- want) < Int32(bitPattern:$1 &- want) }), let item=items[next], nowMs-item.arrivalMs >= targetDelayMs else { return nil }
        let gap=Int(next &- want); if (1...63).contains(gap) { onLoss(want, gap) }; expected=next
        // The next call returns the newly expected frame; no recursion while holding lock.
        return nil
    }
    public func reset() { lock.lock(); defer { lock.unlock() }; items.removeAll(); expected=nil; lastSeq=nil; transit=nil; played=false; jitterMs=0; targetDelayMs=audio ? 60 : 90 }
}

public struct SynqQosDecision { public let audioBitrate: Int; public let videoBitrate: Int; public let fps: Int; public let width: Int; public let height: Int; public let requestKeyFrame: Bool }
/// AIMD controller; values are conservative and clamped to supported encoder ranges.
public final class SynqAdaptiveBitrate {
    private let minVideo: Double; private let maxVideo: Double; private var bitrate=700_000.0; private var loss=0.0; private var rtt=0.0; private var queue=0.0; private var last=0.0
    public init(minVideo: Int=120_000,maxVideo: Int=1_800_000) { self.minVideo=Double(minVideo); self.maxVideo=Double(maxVideo) }
    public func update(lossRate: Double,rttMs: Double,queueMs: Double,nowMs: Double=Date.timeIntervalSinceReferenceDate*1000) -> SynqQosDecision {
        loss += (min(1,max(0,lossRate))-loss)*0.25; rtt += (min(5000,max(0,rttMs))-rtt)*0.2; queue += (min(5000,max(0,queueMs))-queue)*0.25
        let bad=loss>0.04 || rtt>350 || queue>180, good=loss<0.01 && rtt<180 && queue<60
        if nowMs-last>1500 { if bad { bitrate=max(minVideo,bitrate*0.72); last=nowMs } else if good { bitrate=min(maxVideo,bitrate+45_000); last=nowMs } }
        let low=bitrate<300_000; return SynqQosDecision(audioBitrate:loss>0.08 ? 16_000 : 24_000,videoBitrate:Int(bitrate),fps:low ? 12 : bitrate<550_000 ? 18 : 24,width:low ? 320 : bitrate<550_000 ? 480 : 1280,height:low ? 180 : bitrate<550_000 ? 270 : 720,requestKeyFrame:bad)
    }
}

/// Short-lived bounded retransmission cache. Store authenticated ciphertext, never plaintext media.
public final class SynqRetransmitCache {
    private struct Entry { let bytes: Data; let time: Double }
    private let lock=NSLock(); private var entries:[UInt32:Entry]=[:]; private let capacity:Int; private let maxAgeMs:Double
    public init(capacity:Int=256,maxAgeMs:Double=1500) { self.capacity=max(1,capacity); self.maxAgeMs=max(1,maxAgeMs) }
    public func remember(sequence:UInt32,ciphertext:Data,nowMs:Double=ProcessInfo.processInfo.systemUptime*1000) {
        lock.lock(); defer{lock.unlock()}; entries[sequence]=Entry(bytes:ciphertext,time:nowMs); expire(nowMs)
        if entries.count>capacity, let oldest=entries.min(by:{$0.value.time<$1.value.time})?.key { entries.removeValue(forKey:oldest) }
    }
    public func get(sequence:UInt32,nowMs:Double=ProcessInfo.processInfo.systemUptime*1000)->Data? {
        lock.lock(); defer{lock.unlock()}; expire(nowMs); return entries[sequence]?.bytes
    }
    public func clear(){lock.lock();defer{lock.unlock()};entries.removeAll()}
    private func expire(_ now:Double){entries=entries.filter{now-$0.value.time<=maxAgeMs}}
}
