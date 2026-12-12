// Synq ONX node: durable messaging queue + authenticated UDP voice-frame relay.
// Transport protocol is Synq-native; no WebRTC or TURN dependency.
package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type Device struct {
	ID        string `json:"id"`
	Token     string `json:"token"`
	PublicKey string `json:"publicKey,omitempty"`
	Created   int64  `json:"created"`
}
type Packet struct {
	V         int             `json:"v"`
	ID        string          `json:"id"`
	From      string          `json:"from"`
	To        string          `json:"to"`
	Kind      string          `json:"kind"`
	CreatedAt int64           `json:"createdAt"`
	ExpiresAt int64           `json:"expiresAt"`
	Hops      int             `json:"hops"`
	MaxHops   int             `json:"maxHops"`
	Payload   json.RawMessage `json:"payload"`
}
type Attachment struct {
	ID      string `json:"id"`
	From    string `json:"from"`
	To      string `json:"to"`
	Size    int64  `json:"size"`
	Created int64  `json:"created"`
}
type State struct {
	Devices     map[string]Device     `json:"devices"`
	Queues      map[string][]Packet   `json:"queues"`
	Attachments map[string]Attachment `json:"attachments,omitempty"`
}
type Node struct {
	mu           sync.Mutex
	state        State
	path         string
	enroll       string
	voice        map[string]*net.UDPAddr
	voiceWS      map[string]*wsPeer
	voiceTickets map[string]voiceTicket
	voiceConn    *net.UDPConn
	lastSequence map[string]uint32
	hasSequence  map[string]bool
}

func newNode(path, enroll string) *Node {
	n := &Node{path: path, enroll: enroll, voice: map[string]*net.UDPAddr{}, voiceWS: map[string]*wsPeer{}, voiceTickets: map[string]voiceTicket{}, lastSequence: map[string]uint32{}, hasSequence: map[string]bool{}, state: State{Devices: map[string]Device{}, Queues: map[string][]Packet{}}}
	b, e := os.ReadFile(path)
	if e == nil {
		_ = json.Unmarshal(b, &n.state)
	}
	if n.state.Devices == nil {
		n.state.Devices = map[string]Device{}
	}
	if n.state.Queues == nil {
		n.state.Queues = map[string][]Packet{}
	}
	if n.state.Attachments == nil {
		n.state.Attachments = map[string]Attachment{}
	}
	return n
}
func (n *Node) persistLocked() error {
	if e := os.MkdirAll(filepath.Dir(n.path), 0700); e != nil {
		return e
	}
	b, e := json.Marshal(n.state)
	if e != nil {
		return e
	}
	tmp := n.path + ".tmp"
	f, e := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if e != nil {
		return e
	}
	if _, e = f.Write(b); e != nil {
		_ = f.Close()
		return e
	}
	if e = f.Sync(); e != nil {
		_ = f.Close()
		return e
	}
	if e = f.Close(); e != nil {
		return e
	}
	if e = os.Rename(tmp, n.path); e != nil {
		return e
	}
	if dir, err := os.Open(filepath.Dir(n.path)); err == nil {
		_ = dir.Sync()
		_ = dir.Close()
	}
	return nil
}
func token() string {
	b := make([]byte, 32)
	if _, e := rand.Read(b); e != nil {
		panic(e)
	}
	return hex.EncodeToString(b)
}
func (n *Node) auth(r *http.Request) (Device, bool) {
	id := r.Header.Get("X-Synq-Device")
	t := r.Header.Get("Authorization")
	t = strings.TrimPrefix(t, "Bearer ")
	n.mu.Lock()
	defer n.mu.Unlock()
	d, ok := n.state.Devices[id]
	return d, ok && subtle.ConstantTimeCompare([]byte(d.Token), []byte(t)) == 1
}
func write(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

var launchCountries = map[string][]string{
	"africa": {"DZ", "AO", "BJ", "BW", "BF", "BI", "CV", "CM", "CF", "TD", "KM", "CG", "CD", "CI", "DJ", "EG", "GQ", "ER", "SZ", "ET", "GA", "GM", "GH", "GN", "GW", "KE", "LS", "LR", "LY", "MG", "MW", "ML", "MR", "MU", "MA", "MZ", "NA", "NE", "NG", "RW", "ST", "SN", "SC", "SL", "SO", "ZA", "SS", "SD", "TZ", "TG", "TN", "UG", "ZM", "ZW"},
	"asia":   {"AF", "AM", "AZ", "BH", "BD", "BT", "BN", "KH", "CN", "CY", "GE", "IN", "ID", "IR", "IQ", "IL", "JP", "JO", "KZ", "KW", "KG", "LA", "LB", "MY", "MV", "MN", "MM", "NP", "KP", "OM", "PK", "PS", "PH", "QA", "SA", "SG", "KR", "LK", "SY", "TW", "TJ", "TH", "TL", "TR", "TM", "AE", "UZ", "VN", "YE", "RU"},
	"europe": {"AL", "AD", "AT", "BY", "BE", "BA", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "GE", "DE", "GR", "HU", "IS", "IE", "IT", "KZ", "LV", "LI", "LT", "LU", "MT", "MD", "MC", "ME", "NL", "MK", "NO", "PL", "PT", "RO", "RU", "SM", "RS", "SK", "SI", "ES", "SE", "CH", "TR", "UA", "GB", "VA", "XK", "AM", "AZ"},
}

// Encrypted attachment bytes are opaque to ONX. The client encrypts the file and
// wraps its file key for the recipient before sending the metadata envelope.
func (n *Node) attachment(w http.ResponseWriter, r *http.Request) {
	d, ok := n.auth(r)
	if !ok {
		http.Error(w, "unauthorized", 401)
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/v1/attachments/")
	if id == "" || strings.Contains(id, "/") || len(id) > 64 {
		http.Error(w, "invalid attachment id", 400)
		return
	}
	root := filepath.Join(filepath.Dir(n.path), "attachments")
	if r.Method == http.MethodPut {
		to := r.Header.Get("X-Synq-Recipient")
		if to == "" || to == d.ID {
			http.Error(w, "invalid recipient", 400)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 20<<20)
		body, err := io.ReadAll(r.Body)
		if err != nil || len(body) == 0 {
			http.Error(w, "invalid attachment body (max 20 MiB)", 413)
			return
		}
		n.mu.Lock()
		_, recipientExists := n.state.Devices[to]
		_, exists := n.state.Attachments[id]
		if !recipientExists || exists {
			n.mu.Unlock()
			http.Error(w, "recipient unavailable or attachment exists", 409)
			return
		}
		n.mu.Unlock()
		if err := os.MkdirAll(root, 0700); err != nil {
			http.Error(w, "storage failure", 500)
			return
		}
		tmp := filepath.Join(root, id+".tmp")
		final := filepath.Join(root, id+".blob")
		f, err := os.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			http.Error(w, "storage failure", 500)
			return
		}
		_, writeErr := f.Write(body)
		syncErr := f.Sync()
		closeErr := f.Close()
		if writeErr != nil || syncErr != nil || closeErr != nil {
			_ = os.Remove(tmp)
			http.Error(w, "storage failure", 500)
			return
		}
		if err = os.Rename(tmp, final); err != nil {
			_ = os.Remove(tmp)
			http.Error(w, "storage failure", 500)
			return
		}
		n.mu.Lock()
		n.state.Attachments[id] = Attachment{ID: id, From: d.ID, To: to, Size: int64(len(body)), Created: time.Now().Unix()}
		err = n.persistLocked()
		n.mu.Unlock()
		if err != nil {
			_ = os.Remove(final)
			http.Error(w, "storage failure", 500)
			return
		}
		write(w, 201, map[string]any{"id": id, "size": len(body)})
		return
	}
	if r.Method == http.MethodGet {
		n.mu.Lock()
		a, exists := n.state.Attachments[id]
		allowed := exists && (a.From == d.ID || a.To == d.ID)
		n.mu.Unlock()
		if !allowed {
			http.NotFound(w, r)
			return
		}
		f, err := os.Open(filepath.Join(root, id+".blob"))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		_, _ = io.Copy(w, io.LimitReader(f, 20<<20))
		return
	}
	http.Error(w, "PUT or GET required", 405)
}

func (n *Node) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/attachments/", n.attachment)
	mux.HandleFunc("/v1/voice-ticket", n.voiceTicket)
	mux.HandleFunc("/v1/voice", n.websocketVoice)
	mux.HandleFunc("/v1/regions", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			http.Error(w, "GET required", 405)
			return
		}
		write(w, 200, map[string]any{"launch": launchCountries, "planned": []string{"north-america", "oceania"}})
	})
	mux.HandleFunc("/v1/health", func(w http.ResponseWriter, r *http.Request) {
		write(w, 200, map[string]any{"status": "ok", "service": "synq-onx", "protocol": 1})
	})
	mux.HandleFunc("/v1/enroll", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "POST required", 405)
			return
		}
		var in struct{ ID, PublicKey, EnrollmentKey string }
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&in) != nil || in.ID == "" || in.EnrollmentKey == "" {
			http.Error(w, "invalid enrollment", 400)
			return
		}
		if n.enroll == "" || subtle.ConstantTimeCompare([]byte(in.EnrollmentKey), []byte(n.enroll)) != 1 {
			http.Error(w, "enrollment denied", 403)
			return
		}
		d := Device{ID: in.ID, Token: token(), PublicKey: in.PublicKey, Created: time.Now().Unix()}
		n.mu.Lock()
		n.state.Devices[d.ID] = d
		e := n.persistLocked()
		n.mu.Unlock()
		if e != nil {
			http.Error(w, "storage failure", 500)
			return
		}
		write(w, 201, map[string]string{"deviceId": d.ID, "token": d.Token})
	})
	mux.HandleFunc("/v1/message", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "POST required", 405)
			return
		}
		d, ok := n.auth(r)
		if !ok {
			http.Error(w, "unauthorized", 401)
			return
		}
		var p Packet
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&p) != nil {
			http.Error(w, "invalid packet", 400)
			return
		}
		if p.V != 1 || p.ID == "" || p.To == "" || p.From != d.ID || p.MaxHops < 1 || p.MaxHops > 32 || p.Hops < 0 || p.Hops > p.MaxHops || p.ExpiresAt <= time.Now().UnixMilli() || p.ExpiresAt > time.Now().Add(30*24*time.Hour).UnixMilli() {
			http.Error(w, "invalid envelope", 400)
			return
		}
		n.mu.Lock()
		if _, exists := n.state.Devices[p.To]; !exists {
			n.mu.Unlock()
			http.Error(w, "recipient not enrolled", 404)
			return
		}
		queue := n.state.Queues[p.To]
		if len(queue) >= 10000 {
			n.mu.Unlock()
			http.Error(w, "recipient queue full", 429)
			return
		}
		for _, queued := range queue {
			if queued.ID == p.ID {
				n.mu.Unlock()
				write(w, 202, map[string]any{"accepted": true, "packetId": p.ID, "duplicate": true})
				return
			}
		}
		n.state.Queues[p.To] = append(queue, p)
		e := n.persistLocked()
		n.mu.Unlock()
		if e != nil {
			http.Error(w, "storage failure", 500)
			return
		}
		write(w, 202, map[string]any{"accepted": true, "packetId": p.ID})
	})
	mux.HandleFunc("/v1/poll", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			http.Error(w, "GET required", 405)
			return
		}
		d, ok := n.auth(r)
		if !ok {
			http.Error(w, "unauthorized", 401)
			return
		}
		n.mu.Lock()
		q := n.state.Queues[d.ID]
		now := time.Now().UnixMilli()
		out := make([]Packet, 0, len(q))
		for _, p := range q {
			if p.ExpiresAt > now {
				out = append(out, p)
			}
		}
		// Keep unexpired messages until the recipient explicitly acknowledges them.
		n.state.Queues[d.ID] = out
		e := n.persistLocked()
		n.mu.Unlock()
		if e != nil {
			http.Error(w, "storage failure", 500)
			return
		}
		write(w, 200, out)
	})
	mux.HandleFunc("/v1/ack", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "POST required", 405)
			return
		}
		d, ok := n.auth(r)
		if !ok {
			http.Error(w, "unauthorized", 401)
			return
		}
		var in struct {
			IDs []string `json:"ids"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 65536)).Decode(&in) != nil || len(in.IDs) > 500 {
			http.Error(w, "invalid acknowledgement", 400)
			return
		}
		acked := make(map[string]bool, len(in.IDs))
		for _, id := range in.IDs {
			if id != "" {
				acked[id] = true
			}
		}
		n.mu.Lock()
		q := n.state.Queues[d.ID]
		kept := make([]Packet, 0, len(q))
		for _, p := range q {
			if !acked[p.ID] {
				kept = append(kept, p)
			}
		}
		n.state.Queues[d.ID] = kept
		e := n.persistLocked()
		n.mu.Unlock()
		if e != nil {
			http.Error(w, "storage failure", 500)
			return
		}
		write(w, 200, map[string]any{"acknowledged": len(acked)})
	})
	return cors(mux)
}

func (n *Node) voiceLoop(conn *net.UDPConn) {
	buf := make([]byte, 2048)
	for {
		sz, addr, e := conn.ReadFromUDP(buf)
		if e != nil {
			log.Println("voice read:", e)
			continue
		}
		// Read the claimed source only to locate its credential; ParseODC then
		// authenticates the complete datagram with that device's secret token.
		if sz < odcHeader+odcMAC || string(buf[:4]) != "ONXD" {
			continue
		}
		fl := int(buf[6])
		if fl == 0 || fl > 64 || sz < odcHeader+fl+odcMAC {
			continue
		}
		from := string(buf[odcHeader : odcHeader+fl])
		n.mu.Lock()
		d, ok := n.state.Devices[from]
		n.mu.Unlock()
		if !ok {
			continue
		}
		frame, err := ParseODC(buf[:sz], []byte(d.Token))
		if err != nil {
			continue
		}
		n.mu.Lock()
		if n.hasSequence[frame.From] && int32(frame.Sequence-n.lastSequence[frame.From]) <= 0 {
			n.mu.Unlock()
			continue
		}
		n.lastSequence[frame.From] = frame.Sequence
		n.hasSequence[frame.From] = true
		n.mu.Unlock()
		if frame.Type == odcRegister {
			n.mu.Lock()
			n.voice[frame.From] = addr
			n.mu.Unlock()
			ack, _ := (ODCFrame{Type: odcRegister, From: "onx-node", To: frame.From}).Marshal([]byte(d.Token))
			_, _ = conn.WriteToUDP(ack, addr)
			continue
		}
		if frame.Type != odcVoice || frame.To == "" {
			continue
		}
		n.mu.Lock()
		registeredSource := n.voice[frame.From] != nil
		dest := n.voice[frame.To]
		destWS := n.voiceWS[frame.To]
		destinationDevice, destinationExists := n.state.Devices[frame.To]
		n.mu.Unlock()
		if !registeredSource || (dest == nil && destWS == nil) || !destinationExists {
			continue
		}
		// Re-authenticate the opaque source frame with the recipient's device key.
		// This lets each endpoint verify the relay packet without sharing device tokens.
		relay, err := (ODCFrame{Type: odcVoice, Sequence: frame.Sequence, CallID: frame.CallID, From: frame.From, To: frame.To, Payload: frame.Payload}).Marshal([]byte(destinationDevice.Token))
		if err == nil {
			if destWS != nil {
				_ = destWS.writeBinary(relay)
			} else {
				_, _ = conn.WriteToUDP(relay, dest)
			}
		}
	}
}
func cors(next http.Handler) http.Handler {
	allowed := strings.Split(os.Getenv("SYNQ_ALLOWED_ORIGINS"), ",")
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" {
			permit := false
			if len(allowed) == 1 && strings.TrimSpace(allowed[0]) == "" {
				permit = true
			} else {
				for _, item := range allowed {
					if strings.TrimSpace(item) == origin {
						permit = true
						break
					}
				}
			}
			if permit {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Add("Vary", "Origin")
			}
		}
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Synq-Device, X-Synq-Recipient")
		w.Header().Set("Access-Control-Max-Age", "600")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func main() {
	addr := os.Getenv("SYNQ_HTTP_ADDR")
	if addr == "" {
		addr = ":8088"
	}
	udpAddr := os.Getenv("SYNQ_VOICE_ADDR")
	if udpAddr == "" {
		udpAddr = ":8089"
	}
	db := os.Getenv("SYNQ_STATE_FILE")
	if db == "" {
		db = "./data/onx-state.json"
	}
	n := newNode(db, os.Getenv("SYNQ_ENROLLMENT_KEY"))
	u, e := net.ResolveUDPAddr("udp", udpAddr)
	if e != nil {
		log.Fatal(e)
	}
	c, e := net.ListenUDP("udp", u)
	if e != nil {
		log.Fatal(e)
	}
	n.voiceConn = c
	go n.voiceLoop(c)
	s := &http.Server{Addr: addr, Handler: n.handler(), ReadHeaderTimeout: 5 * time.Second}
	log.Printf("Synq ONX HTTP/WebSocket %s, ODC voice UDP %s", addr, udpAddr)
	log.Fatal(s.ListenAndServe())
}
