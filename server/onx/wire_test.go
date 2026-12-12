package main

import (
	"bytes"
	"testing"
)

func TestODCRoundTrip(t *testing.T) {
	key := []byte("0123456789abcdef0123456789abcdef")
	f := ODCFrame{Type: odcVoice, Sequence: 42, From: "synq:alice", To: "synq:bob", Payload: []byte{1, 2, 3}}
	f.CallID[0] = 9
	b, e := f.Marshal(key)
	if e != nil {
		t.Fatal(e)
	}
	got, e := ParseODC(b, key)
	if e != nil {
		t.Fatal(e)
	}
	if got.Sequence != 42 || got.From != f.From || got.To != f.To || !bytes.Equal(got.Payload, f.Payload) {
		t.Fatalf("roundtrip mismatch: %#v", got)
	}
}
func TestODCRejectsTamper(t *testing.T) {
	key := []byte("0123456789abcdef")
	b, e := (ODCFrame{Type: odcRegister, From: "device"}).Marshal(key)
	if e != nil {
		t.Fatal(e)
	}
	b[len(b)-33] ^= 1
	if _, e = ParseODC(b, key); e == nil {
		t.Fatal("tampered frame accepted")
	}
}
func TestODCRejectsOversize(t *testing.T) {
	key := []byte("0123456789abcdef")
	if _, e := (ODCFrame{Type: odcVoice, From: "x", Payload: make([]byte, odcMaxPayload+1)}).Marshal(key); e == nil {
		t.Fatal("oversize accepted")
	}
}
