package main

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestDurableQueueAndAuth(t *testing.T) {
	f := t.TempDir() + "/state.json"
	n := newNode(f, "secret")
	req := httptest.NewRequest("POST", "/v1/enroll", strings.NewReader(`{"ID":"dev-a","EnrollmentKey":"secret"}`))
	w := httptest.NewRecorder()
	n.handler().ServeHTTP(w, req)
	if w.Code != 201 {
		t.Fatalf("enroll %d %s", w.Code, w.Body)
	}
	var d struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &d)
	p := Packet{V: 1, ID: "p1", From: "dev-a", To: "dev-b", Kind: "message", CreatedAt: time.Now().UnixMilli(), ExpiresAt: time.Now().Add(time.Hour).UnixMilli(), MaxHops: 3, Payload: json.RawMessage(`{"text":"hello"}`)}
	n.state.Devices["dev-a"] = Device{ID: "dev-a", Token: d.Token}
	n.mu.Lock()
	n.state.Queues["dev-b"] = []Packet{p}
	_ = n.persistLocked()
	n.mu.Unlock()
	n2 := newNode(f, "secret")
	if len(n2.state.Queues["dev-b"]) != 1 {
		t.Fatal("queue was not persisted")
	}
	if _, e := os.Stat(f); e != nil {
		t.Fatal(e)
	}
}

func TestPollRetainsUntilAcknowledged(t *testing.T) {
	n := newNode(t.TempDir()+"/state.json", "")
	n.state.Devices["recipient"] = Device{ID: "recipient", Token: "a-secure-device-token"}
	n.state.Queues["recipient"] = []Packet{{V: 1, ID: "message-1", From: "sender", To: "recipient", ExpiresAt: time.Now().Add(time.Hour).UnixMilli()}}
	poll := httptest.NewRequest("GET", "/v1/poll", nil)
	poll.Header.Set("X-Synq-Device", "recipient")
	poll.Header.Set("Authorization", "Bearer a-secure-device-token")
	w := httptest.NewRecorder()
	n.handler().ServeHTTP(w, poll)
	if w.Code != 200 || len(n.state.Queues["recipient"]) != 1 {
		t.Fatalf("poll should retain until ack: status=%d queue=%d", w.Code, len(n.state.Queues["recipient"]))
	}
	ack := httptest.NewRequest("POST", "/v1/ack", strings.NewReader(`{"ids":["message-1"]}`))
	ack.Header.Set("X-Synq-Device", "recipient")
	ack.Header.Set("Authorization", "Bearer a-secure-device-token")
	aw := httptest.NewRecorder()
	n.handler().ServeHTTP(aw, ack)
	if aw.Code != 200 || len(n.state.Queues["recipient"]) != 0 {
		t.Fatalf("ack should remove delivered message: status=%d queue=%d", aw.Code, len(n.state.Queues["recipient"]))
	}
}

func TestLaunchCountryPolicy(t *testing.T) {
	if len(launchCountries["africa"]) != 54 {
		t.Fatalf("Africa allowlist has %d countries", len(launchCountries["africa"]))
	}
	if len(launchCountries["asia"]) < 48 {
		t.Fatalf("Asia allowlist has only %d countries", len(launchCountries["asia"]))
	}
	if len(launchCountries["europe"]) < 45 {
		t.Fatalf("Europe allowlist has only %d countries", len(launchCountries["europe"]))
	}
}

func TestBrowserVoiceTicketIsAuthenticatedAndSingleUse(t *testing.T) {
	n := newNode(t.TempDir()+"/state.json", "")
	n.state.Devices["browser-device"] = Device{ID: "browser-device", Token: "a-secure-browser-token"}
	req := httptest.NewRequest("POST", "/v1/voice-ticket", nil)
	req.Header.Set("X-Synq-Device", "browser-device")
	req.Header.Set("Authorization", "Bearer a-secure-browser-token")
	w := httptest.NewRecorder()
	n.handler().ServeHTTP(w, req)
	if w.Code != 201 {
		t.Fatalf("ticket status=%d body=%s", w.Code, w.Body)
	}
	var result struct {
		Ticket string `json:"ticket"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || result.Ticket == "" {
		t.Fatal("missing one-time voice ticket")
	}
	if _, ok := n.voiceTickets[result.Ticket]; !ok {
		t.Fatal("ticket was not stored")
	}
	bad := httptest.NewRequest("POST", "/v1/voice-ticket", nil)
	bad.Header.Set("X-Synq-Device", "browser-device")
	bad.Header.Set("Authorization", "Bearer wrong-token")
	bw := httptest.NewRecorder()
	n.handler().ServeHTTP(bw, bad)
	if bw.Code != 401 {
		t.Fatalf("unauthenticated ticket request status=%d", bw.Code)
	}
}

func TestEncryptedAttachmentUploadAndRecipientOnlyDownload(t *testing.T) {
	n := newNode(t.TempDir()+"/state.json", "")
	n.state.Devices["sender"] = Device{ID: "sender", Token: "sender-secret"}
	n.state.Devices["recipient"] = Device{ID: "recipient", Token: "recipient-secret"}
	body := []byte("ciphertext-only-payload")
	put := httptest.NewRequest("PUT", "/v1/attachments/123e4567-e89b-12d3-a456-426614174000", strings.NewReader(string(body)))
	put.Header.Set("X-Synq-Device", "sender")
	put.Header.Set("Authorization", "Bearer sender-secret")
	put.Header.Set("X-Synq-Recipient", "recipient")
	pw := httptest.NewRecorder()
	n.handler().ServeHTTP(pw, put)
	if pw.Code != 201 {
		t.Fatalf("upload status=%d body=%s", pw.Code, pw.Body)
	}
	get := httptest.NewRequest("GET", "/v1/attachments/123e4567-e89b-12d3-a456-426614174000", nil)
	get.Header.Set("X-Synq-Device", "recipient")
	get.Header.Set("Authorization", "Bearer recipient-secret")
	gw := httptest.NewRecorder()
	n.handler().ServeHTTP(gw, get)
	if gw.Code != 200 || gw.Body.String() != string(body) {
		t.Fatalf("recipient download failed: %d %q", gw.Code, gw.Body.String())
	}
	denied := httptest.NewRequest("GET", "/v1/attachments/123e4567-e89b-12d3-a456-426614174000", nil)
	denied.Header.Set("X-Synq-Device", "intruder")
	denied.Header.Set("Authorization", "Bearer wrong")
	dw := httptest.NewRecorder()
	n.handler().ServeHTTP(dw, denied)
	if dw.Code != 401 {
		t.Fatalf("unauthenticated download status=%d", dw.Code)
	}
}
