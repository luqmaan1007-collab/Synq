package main

import (
	"bufio"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const wsGUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

type wsPeer struct {
	conn net.Conn
	mu   sync.Mutex
}

func (p *wsPeer) writeBinary(payload []byte) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if len(payload) > 65535 {
		return errors.New("websocket payload too large")
	}
	var h []byte
	if len(payload) < 126 {
		h = []byte{0x82, byte(len(payload))}
	} else {
		h = []byte{0x82, 126, byte(len(payload) >> 8), byte(len(payload))}
	}
	if _, err := p.conn.Write(append(h, payload...)); err != nil {
		return err
	}
	return nil
}

func readWSFrame(r *bufio.Reader) (byte, []byte, error) {
	b0, err := r.ReadByte()
	if err != nil {
		return 0, nil, err
	}
	b1, err := r.ReadByte()
	if err != nil {
		return 0, nil, err
	}
	if b0&0x70 != 0 {
		return 0, nil, errors.New("unsupported websocket extension")
	}
	op := b0 & 0x0f
	masked := b1&0x80 != 0
	if !masked {
		return 0, nil, errors.New("client websocket frame must be masked")
	}
	n := uint64(b1 & 0x7f)
	if n == 126 {
		var x [2]byte
		if _, err = io.ReadFull(r, x[:]); err != nil {
			return 0, nil, err
		}
		n = uint64(binary.BigEndian.Uint16(x[:]))
	} else if n == 127 {
		var x [8]byte
		if _, err = io.ReadFull(r, x[:]); err != nil {
			return 0, nil, err
		}
		n = binary.BigEndian.Uint64(x[:])
	}
	if n > 2048 {
		return 0, nil, errors.New("websocket frame too large")
	}
	var mask [4]byte
	if _, err = io.ReadFull(r, mask[:]); err != nil {
		return 0, nil, err
	}
	payload := make([]byte, int(n))
	if _, err = io.ReadFull(r, payload); err != nil {
		return 0, nil, err
	}
	for i := range payload {
		payload[i] ^= mask[i&3]
	}
	return op, payload, nil
}

func upgradeWebSocket(w http.ResponseWriter, r *http.Request) (*wsPeer, *bufio.Reader, error) {
	if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") || !strings.Contains(strings.ToLower(r.Header.Get("Connection")), "upgrade") {
		return nil, nil, errors.New("websocket upgrade required")
	}
	key := r.Header.Get("Sec-WebSocket-Key")
	if key == "" {
		return nil, nil, errors.New("missing websocket key")
	}
	h, ok := w.(http.Hijacker)
	if !ok {
		return nil, nil, errors.New("hijacking unavailable")
	}
	conn, rw, err := h.Hijack()
	if err != nil {
		return nil, nil, err
	}
	sum := sha1.Sum([]byte(key + wsGUID))
	accept := base64.StdEncoding.EncodeToString(sum[:])
	_, err = rw.WriteString("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n")
	if err == nil {
		err = rw.Flush()
	}
	if err != nil {
		conn.Close()
		return nil, nil, err
	}
	return &wsPeer{conn: conn}, rw.Reader, nil
}

func (n *Node) voiceTicket(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		http.Error(w, "POST required", 405)
		return
	}
	d, ok := n.auth(r)
	if !ok {
		http.Error(w, "unauthorized", 401)
		return
	}
	t := token()
	n.mu.Lock()
	for old, entry := range n.voiceTickets {
		if time.Now().After(entry.Expires) {
			delete(n.voiceTickets, old)
		}
	}
	if n.voiceTickets == nil {
		n.voiceTickets = map[string]voiceTicket{}
	}
	n.voiceTickets[t] = voiceTicket{DeviceID: d.ID, Expires: time.Now().Add(30 * time.Second)}
	n.mu.Unlock()
	write(w, 201, map[string]string{"ticket": t, "websocket": "/v1/voice"})
}

type voiceTicket struct {
	DeviceID string
	Expires  time.Time
}

func (n *Node) websocketVoice(w http.ResponseWriter, r *http.Request) {
	t := r.URL.Query().Get("ticket")
	n.mu.Lock()
	ticket, ok := n.voiceTickets[t]
	if ok {
		delete(n.voiceTickets, t)
	}
	d, deviceOK := n.state.Devices[ticket.DeviceID]
	n.mu.Unlock()
	if !ok || !deviceOK || time.Now().After(ticket.Expires) {
		http.Error(w, "invalid or expired voice ticket", 401)
		return
	}
	peer, reader, err := upgradeWebSocket(w, r)
	if err != nil {
		return
	}
	defer peer.conn.Close()
	defer func() {
		n.mu.Lock()
		if n.voiceWS[ticket.DeviceID] == peer {
			delete(n.voiceWS, ticket.DeviceID)
		}
		n.mu.Unlock()
	}()
	for {
		op, payload, e := readWSFrame(reader)
		if e != nil {
			return
		}
		switch op {
		case 8:
			return
		case 9:
			peer.mu.Lock()
			_, _ = peer.conn.Write(append([]byte{0x8a, byte(len(payload))}, payload...))
			peer.mu.Unlock()
			continue
		case 10:
			continue
		case 2:
		default:
			continue
		}
		if len(payload) > 2048 || len(payload) < odcHeader+odcMAC {
			continue
		}
		frame, e := ParseODC(payload, []byte(d.Token))
		if e != nil || frame.From != ticket.DeviceID {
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
			n.voiceWS[ticket.DeviceID] = peer
			n.mu.Unlock()
			ack, _ := (ODCFrame{Type: odcRegister, From: "onx-node", To: ticket.DeviceID}).Marshal([]byte(d.Token))
			_ = peer.writeBinary(ack)
			continue
		}
		if frame.Type != odcVoice || frame.To == "" {
			continue
		}
		n.mu.Lock()
		registered := n.voiceWS[frame.From] == peer
		destWS := n.voiceWS[frame.To]
		destUDP := n.voice[frame.To]
		destDevice, destOK := n.state.Devices[frame.To]
		n.mu.Unlock()
		if !registered || !destOK {
			continue
		}
		relay, e := (ODCFrame{Type: odcVoice, Sequence: frame.Sequence, CallID: frame.CallID, From: frame.From, To: frame.To, Payload: frame.Payload}).Marshal([]byte(destDevice.Token))
		if e != nil {
			continue
		}
		if destWS != nil {
			_ = destWS.writeBinary(relay)
		} else if destUDP != nil && n.voiceConn != nil {
			_, _ = n.voiceConn.WriteToUDP(relay, destUDP)
		}
	}
}
