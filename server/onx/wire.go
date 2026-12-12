package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"strings"
)

// ONX Datagram Capsule (ODC) is Synq's binary wire protocol carried by UDP.
// UDP is only the packet carrier; ODC defines framing, addressing, sequence,
// call identity, payload limits and per-device message authentication.
const (
	odcVersion    byte = 1
	odcRegister   byte = 1
	odcVoice      byte = 2
	odcHeader          = 30
	odcMAC             = 32
	odcMaxPayload      = 1100
)

var odcMagic = [4]byte{'O', 'N', 'X', 'D'}

type ODCFrame struct {
	Type     byte
	Sequence uint32
	CallID   [16]byte
	From, To string
	Payload  []byte
}

func (f ODCFrame) Marshal(key []byte) ([]byte, error) {
	if len(key) < 16 || len(f.From) == 0 || len(f.From) > 64 || len(f.To) > 64 || len(f.Payload) > odcMaxPayload || (f.Type != odcRegister && f.Type != odcVoice) {
		return nil, errors.New("invalid ODC frame")
	}
	b := make([]byte, odcHeader+len(f.From)+len(f.To)+len(f.Payload)+odcMAC)
	copy(b[:4], odcMagic[:])
	b[4] = odcVersion
	b[5] = f.Type
	b[6] = byte(len(f.From))
	b[7] = byte(len(f.To))
	binary.BigEndian.PutUint32(b[8:12], f.Sequence)
	copy(b[12:28], f.CallID[:])
	binary.BigEndian.PutUint16(b[28:30], uint16(len(f.Payload)))
	off := odcHeader
	copy(b[off:], f.From)
	off += len(f.From)
	copy(b[off:], f.To)
	off += len(f.To)
	copy(b[off:], f.Payload)
	mac := hmac.New(sha256.New, key)
	mac.Write(b[:len(b)-odcMAC])
	copy(b[len(b)-odcMAC:], mac.Sum(nil))
	return b, nil
}
func ParseODC(b, key []byte) (ODCFrame, error) {
	var f ODCFrame
	if len(b) < odcHeader+odcMAC || !hmac.Equal(b[:4], odcMagic[:]) || b[4] != odcVersion {
		return f, errors.New("invalid ODC header")
	}
	fl, tl := int(b[6]), int(b[7])
	pl := int(binary.BigEndian.Uint16(b[28:30]))
	if fl == 0 || fl > 64 || tl > 64 || pl > odcMaxPayload || len(b) != odcHeader+fl+tl+pl+odcMAC {
		return f, errors.New("invalid ODC lengths")
	}
	mac := hmac.New(sha256.New, key)
	mac.Write(b[:len(b)-odcMAC])
	if !hmac.Equal(b[len(b)-odcMAC:], mac.Sum(nil)) {
		return f, errors.New("ODC authentication failed")
	}
	f.Type = b[5]
	if f.Type != odcRegister && f.Type != odcVoice {
		return f, errors.New("unknown ODC frame type")
	}
	f.Sequence = binary.BigEndian.Uint32(b[8:12])
	copy(f.CallID[:], b[12:28])
	off := odcHeader
	f.From = string(b[off : off+fl])
	off += fl
	f.To = string(b[off : off+tl])
	off += tl
	f.Payload = append([]byte(nil), b[off:off+pl]...)
	if strings.ContainsAny(f.From+f.To, "\x00\r\n") {
		return ODCFrame{}, errors.New("invalid ODC address")
	}
	return f, nil
}
