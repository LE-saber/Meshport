package agent

import (
	"encoding/base64"
	"encoding/json"
	"meshport/pkg/enrollment"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRecoverPinnedKeys(t *testing.T) {
	a := newTestAgent(t)
	s := a.st.get()
	var code string
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/devices/auth/challenge", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(`{"nonce":"test"}`)) })
	mux.HandleFunc("/api/v1/devices/auth/login", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(`{"token":"test"}`)) })
	mux.HandleFunc("/api/v1/me/device", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(map[string]any{"device": map[string]string{"id": "a", "status": "active", "box_pubkey": s.boxPub()}})
	})
	mux.HandleFunc("/api/v1/me/device/key-backup", func(w http.ResponseWriter, r *http.Request) {
		var v struct{ Code string }
		json.NewDecoder(r.Body).Decode(&v)
		code = v.Code
		w.Write([]byte("{}"))
	})
	ts := httptest.NewTLSServer(mux)
	defer ts.Close()
	a.st.update(func(st *State) {
		st.DeviceID = "a"
		st.Server = ts.URL
		st.ServerPin = enrollment.Pin(ts.Certificate())
	})
	const pw = "unique long test password"
	keyRequest(a, "POST", "/local/keys/password", map[string]string{"password": pw, "confirmation": pw}, true)
	backup := func(p string) int {
		return keyRequest(a, "POST", "/local/keys/backup", map[string]string{"password": p}, true).Code
	}
	if backup("wrong") == 200 || backup(pw) != 200 {
		t.Fatal("backup password")
	}
	raw, _ := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(code, recoveryPrefix))
	if len(raw) == 0 || strings.Contains(string(raw), s.Identity) || strings.Contains(string(raw), s.BoxKey) || strings.Contains(string(raw), pw) {
		t.Fatal("backup disclosure")
	}
	b := newTestAgent(t)
	restore := func(c, p string) int {
		return keyRequest(b, "POST", "/local/keys/restore", map[string]string{"password": p, "code": c}, true).Code
	}
	raw[50] ^= 1
	if restore(code, "wrong password") == 200 || restore(recoveryPrefix+base64.RawURLEncoding.EncodeToString(raw), pw) == 200 || b.st.get().DeviceID != "" {
		t.Fatal("bad backup accepted")
	}
	if n := restore(code, pw); n != 200 {
		t.Fatal("restore", n)
	}
	rb := b.st.get()
	if rb.Identity != s.Identity || rb.BoxKey != s.BoxKey || rb.DeviceID != "a" || restore(code, pw) == 200 {
		t.Fatal("state mismatch")
	}
}
