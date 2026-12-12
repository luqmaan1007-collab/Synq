import Foundation
import CryptoKit

/// ONX/1 durable message transport shared by Synq web, Android and iOS clients.
public final class ONXMessaging {
    public struct Envelope: Codable {
        public let v: Int; public let id: String; public let from: String; public let to: String; public let kind: String
        public let createdAt: Int64; public let expiresAt: Int64; public let hops: Int; public let maxHops: Int
        public let payload: [String: String]
    }
    private let baseURL: URL; private let deviceID: String; private let token: String
    private let session: URLSession
    public init(baseURL: URL, deviceID: String, token: String, session: URLSession = .shared) {
        self.baseURL = baseURL; self.deviceID = deviceID; self.token = token; self.session = session
    }
    private func request(path: String, method: String, body: Data? = nil) -> URLRequest {
        let url = path.split(separator: "/").reduce(baseURL) { $0.appendingPathComponent(String($1)) }; var r = URLRequest(url: url); r.httpMethod = method; r.httpBody = body
        r.timeoutInterval = 20; r.setValue(deviceID, forHTTPHeaderField: "X-Synq-Device")
        r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if body != nil { r.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        return r
    }
    public func sendMessage(to: String, text: String, ttlMs: Int64 = 604_800_000) async throws -> String {
        guard !to.isEmpty, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw ONXError.invalid }
        let now = Int64(Date().timeIntervalSince1970 * 1000), id = UUID().uuidString.lowercased()
        let packet = Envelope(v: 1, id: id, from: deviceID, to: to, kind: "message", createdAt: now, expiresAt: now + ttlMs, hops: 0, maxHops: 12, payload: ["text": text])
        let data = try JSONEncoder().encode(packet)
        let (_, response) = try await session.data(for: request(path: "v1/message", method: "POST", body: data))
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw ONXError.rejected }
        return id
    }
    public func sendEncryptedMessage(to: String, text: String, sessionKey: Data, conversationID: UUID) async throws -> String {
        guard !to.isEmpty, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, sessionKey.count == 32 else { throw ONXError.invalid }
        let frame = try SynqSGN.sealFrame(key: sessionKey, callID: conversationID.uuidString, plaintext: Data(text.utf8))
        let encoded = frame.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        let now = Int64(Date().timeIntervalSince1970 * 1000), id = UUID().uuidString.lowercased()
        let packet = Envelope(v: 1, id: id, from: deviceID, to: to, kind: "message", createdAt: now, expiresAt: now + 604_800_000, hops: 0, maxHops: 12,
            payload: ["encryption": "SGN/1", "conversationId": conversationID.uuidString, "frame": encoded])
        let data = try JSONEncoder().encode(packet)
        let (_, response) = try await session.data(for: request(path: "v1/message", method: "POST", body: data))
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw ONXError.rejected }
        return id
    }
    public func decryptMessage(frameBase64URL: String, sessionKey: Data, conversationID: UUID) throws -> String {
        var encoded = frameBase64URL.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while encoded.count % 4 != 0 { encoded.append("=") }
        guard let frame = Data(base64Encoded: encoded) else { throw ONXError.invalid }
        let plain = try SynqSGN.openFrame(key: sessionKey, callID: conversationID.uuidString, frame: frame)
        guard let text = String(data: plain, encoding: .utf8) else { throw ONXError.invalid }
        return text
    }

    public func inviteCall(to: String, callID: UUID = UUID()) async throws -> UUID {
        guard !to.isEmpty else { throw ONXError.invalid }
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let packet = Envelope(v: 1, id: UUID().uuidString.lowercased(), from: deviceID, to: to, kind: "call-invite", createdAt: now, expiresAt: now + 60_000, hops: 0, maxHops: 12, payload: ["callId": callID.uuidString, "codec": "opus-48khz-mono+h264-avc-sgn2", "mode": "realtime"])
        let data = try JSONEncoder().encode(packet)
        let (_, response) = try await session.data(for: request(path: "v1/message", method: "POST", body: data))
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw ONXError.rejected }
        return callID
    }
    public func sendMediaFeedback(to: String, callID: UUID, stream: String, firstMissing: UInt32, count: Int, action: String) async throws {
        guard !to.isEmpty, ["audio","video"].contains(stream), (1...64).contains(count), ["nack","pli"].contains(action) else { throw ONXError.invalid }
        let now=Int64(Date().timeIntervalSince1970*1000)
        let packet=Envelope(v:1,id:UUID().uuidString.lowercased(),from:deviceID,to:to,kind:"media-feedback",createdAt:now,expiresAt:now+5000,hops:0,maxHops:4,
            payload:["callId":callID.uuidString,"stream":stream,"firstMissing":String(firstMissing),"count":String(count),"action":action])
        let body=try JSONEncoder().encode(packet); let (_,response)=try await session.data(for:request(path:"v1/message",method:"POST",body:body))
        guard let http=response as? HTTPURLResponse,(200..<300).contains(http.statusCode) else { throw ONXError.rejected }
    }

    public func pollOnce() async throws -> [Envelope] {
        let (data, response) = try await session.data(for: request(path: "v1/poll", method: "GET"))
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw ONXError.rejected }
        return try JSONDecoder().decode([Envelope].self, from: data)
    }
    /// Routes media-feedback only to the active call matching both sender and call ID.
    public func dispatchMediaFeedback(_ envelopes: [Envelope], activeCalls: [UUID: SynqCallSession]) -> [Envelope] {
        var remaining: [Envelope] = []
        for envelope in envelopes {
            guard envelope.kind == "media-feedback", envelope.to == deviceID,
                  let callText = envelope.payload["callId"], let callID = UUID(uuidString: callText),
                  let call = activeCalls[callID], let stream = envelope.payload["stream"],
                  let firstText = envelope.payload["firstMissing"], let first = UInt32(firstText),
                  let countText = envelope.payload["count"], let count = Int(countText), (1...64).contains(count),
                  let action = envelope.payload["action"], ["nack", "pli"].contains(action),
                  call.matchesFeedbackPeer(from: envelope.from, callID: callID) else { remaining.append(envelope); continue }
            call.handleMediaFeedback(stream: stream, frameID: first, action: action, count: count)
        }
        return remaining
    }
    /// Poll and dispatch call feedback before handing unrelated envelopes to the app.
    public func pollAndDispatchMediaFeedback(activeCalls: [UUID: SynqCallSession]) async throws -> [Envelope] {
        let polled = try await pollOnce(); let remaining = dispatchMediaFeedback(polled, activeCalls: activeCalls)
        let remainingIDs = Set(remaining.map(\.id))
        try await acknowledge(ids: polled.filter { $0.kind == "media-feedback" && !remainingIDs.contains($0.id) }.map(\.id))
        return remaining
    }
    public func acknowledge(ids: [String]) async throws {
        guard !ids.isEmpty else { return }
        let body = try JSONSerialization.data(withJSONObject: ["ids": ids])
        let (_, response) = try await session.data(for: request(path: "v1/ack", method: "POST", body: body))
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw ONXError.rejected }
    }
    /// Encrypts a file before upload. The ONX attachment store only receives ciphertext.
    public func sendEncryptedAttachment(to: String, name: String, mime: String, bytes: Data,
                                        sessionKey: Data, conversationID: UUID) async throws -> [String:String] {
        guard !to.isEmpty, !bytes.isEmpty, bytes.count <= 20*1024*1024, sessionKey.count == 32 else { throw ONXError.invalid }
        let id=UUID().uuidString.lowercased(), fileKey=SymmetricKey(size: .bits256)
        let fileKeyData=fileKey.withUnsafeBytes { Data($0) }
        let fileNonce=AES.GCM.Nonce(), wrapNonce=AES.GCM.Nonce()
        let aad=Data("\(id)|\(name)|\(mime)|\(bytes.count)".utf8)
        let fileBox=try AES.GCM.seal(bytes,using:fileKey,nonce:fileNonce,authenticating:aad)
        let fileCipher=Data(fileBox.ciphertext)+fileBox.tag
        let wrapBox=try AES.GCM.seal(fileKeyData,using:SymmetricKey(data:sessionKey),nonce:wrapNonce,authenticating:Data(id.utf8))
        let wrapped=Data(wrapBox.ciphertext)+wrapBox.tag
        var upload=request(path:"v1/attachments/\(id)",method:"PUT",body:fileCipher)
        upload.setValue(to,forHTTPHeaderField:"X-Synq-Recipient")
        upload.setValue("application/octet-stream",forHTTPHeaderField:"Content-Type")
        let (_,uploadResponse)=try await session.data(for:upload)
        guard let uploadHTTP=uploadResponse as? HTTPURLResponse,(200..<300).contains(uploadHTTP.statusCode) else { throw ONXError.rejected }
        func b64(_ d:Data)->String { d.base64EncodedString().replacingOccurrences(of:"+",with:"-").replacingOccurrences(of:"/",with:"_").replacingOccurrences(of:"=",with:"") }
        let payload:[String:String] = ["encryption":"SGN/1-AES256GCM","attachmentId":id,"name":name,"mime":mime,
            "size":String(bytes.count),"fileNonce":b64(Data(fileNonce)),"wrappedKey":b64(wrapped),"wrapNonce":b64(Data(wrapNonce)),"conversationId":conversationID.uuidString]
        let now=Int64(Date().timeIntervalSince1970*1000)
        let packet=Envelope(v:1,id:UUID().uuidString.lowercased(),from:deviceID,to:to,kind:"attachment",createdAt:now,
            expiresAt:now+604_800_000,hops:0,maxHops:12,payload:payload)
        let body=try JSONEncoder().encode(packet)
        let (_,messageResponse)=try await session.data(for:request(path:"v1/message",method:"POST",body:body))
        guard let messageHTTP=messageResponse as? HTTPURLResponse,(200..<300).contains(messageHTTP.statusCode) else { throw ONXError.rejected }
        return payload
    }

    /// Downloads and authenticates an attachment locally; caller decides how to display/save the bytes.
    public func openEncryptedAttachment(payload:[String:String],sessionKey:Data) async throws -> Data {
        guard sessionKey.count==32,payload["encryption"]=="SGN/1-AES256GCM",
              let id=payload["attachmentId"],let name=payload["name"],let mime=payload["mime"],
              let sizeText=payload["size"],let size=Int(sizeText),size>0,size<=20*1024*1024,
              let fileNonceText=payload["fileNonce"],let wrapNonceText=payload["wrapNonce"],let wrappedText=payload["wrappedKey"] else { throw ONXError.invalid }
        func un64(_ s:String)throws->Data { var x=s.replacingOccurrences(of:"-",with:"+").replacingOccurrences(of:"_",with:"/");while x.count%4 != 0{x.append("=")};guard let d=Data(base64Encoded:x) else{throw ONXError.invalid};return d }
        let (encrypted,response)=try await session.data(for:request(path:"v1/attachments/\(id)",method:"GET"))
        guard let http=response as? HTTPURLResponse,(200..<300).contains(http.statusCode) else { throw ONXError.rejected }
        let wrapped=try un64(wrappedText),wrapNonce=try AES.GCM.Nonce(data:un64(wrapNonceText))
        guard wrapped.count>=16 else{throw ONXError.invalid}
        let wrapBox=try AES.GCM.SealedBox(nonce:wrapNonce,ciphertext:wrapped.dropLast(16),tag:wrapped.suffix(16))
        let fileKeyData=try AES.GCM.open(wrapBox,using:SymmetricKey(data:sessionKey),authenticating:Data(id.utf8))
        let fileNonce=try AES.GCM.Nonce(data:un64(fileNonceText));guard encrypted.count>=16 else{throw ONXError.invalid}
        let aad=Data("\(id)|\(name)|\(mime)|\(size)".utf8)
        let fileBox=try AES.GCM.SealedBox(nonce:fileNonce,ciphertext:encrypted.dropLast(16),tag:encrypted.suffix(16))
        let plain=try AES.GCM.open(fileBox,using:SymmetricKey(data:fileKeyData),authenticating:aad)
        guard plain.count==size else{throw ONXError.invalid};return plain
    }

    private enum ONXError: Error { case invalid, rejected }
}
