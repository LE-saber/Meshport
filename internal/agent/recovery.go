package agent

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"golang.org/x/crypto/argon2"
	"golang.org/x/crypto/bcrypt"
	"golang.org/x/crypto/chacha20poly1305"
	"meshport/pkg/client"
	"meshport/pkg/enrollment"
)

// v1 fixes the KDF parameters; untrusted QR data cannot select a memory cost.
// Only the keys and routing information are included, never local history,
// bearer tokens, the password or its verifier.
const recoveryPrefix = "mprestore1."

type keyBundle struct{ Server, Pin, ID, Identity, Box string }

var errRestore = errors.New("invalid recovery code or password")

func bundleKey(pass string, salt []byte) []byte {
	return argon2.IDKey([]byte(pass), salt, 3, 64*1024, 2, chacha20poly1305.KeySize)
}
func sealBundle(b keyBundle, pass string) (string, error) {
	plain, err := json.Marshal(b)
	if err != nil {
		return "", err
	}
	defer clear(plain)
	header := make([]byte, 16+chacha20poly1305.NonceSizeX)
	if _, err = rand.Read(header); err != nil {
		return "", err
	}
	key := bundleKey(pass, header[:16])
	defer clear(key)
	aead, err := chacha20poly1305.NewX(key)
	if err != nil {
		return "", err
	}
	data := aead.Seal(header, header[16:], plain, []byte(recoveryPrefix))
	return recoveryPrefix + base64.RawURLEncoding.EncodeToString(data), nil
}
func openBundle(code, pass string) (keyBundle, error) {
	var b keyBundle
	if !strings.HasPrefix(code, recoveryPrefix) || len(code) > 1600 || len(pass) < 8 || len(pass) > 72 {
		return b, errRestore
	}
	data, err := base64.RawURLEncoding.Strict().DecodeString(code[len(recoveryPrefix):])
	if err != nil || len(data) < 56 {
		return b, errRestore
	}
	key := bundleKey(pass, data[:16])
	defer clear(key)
	aead, err := chacha20poly1305.NewX(key)
	if err != nil {
		return b, err
	}
	plain, err := aead.Open(nil, data[16:40], data[40:], []byte(recoveryPrefix))
	if err != nil {
		return b, errRestore
	}
	defer clear(plain)
	if json.Unmarshal(plain, &b) != nil || b.ID == "" {
		return keyBundle{}, errRestore
	}
	origin, err := normalizeServer(b.Server)
	if err != nil || origin != b.Server || !strings.HasPrefix(origin, "https://") {
		return keyBundle{}, errRestore
	}
	if _, err = enrollment.PinBytes(b.Pin); err != nil {
		return keyBundle{}, errRestore
	}
	tmp := State{Identity: b.Identity, BoxKey: b.Box}
	if tmp.identity() == nil || tmp.boxPriv() == nil {
		return keyBundle{}, errRestore
	}
	return b, nil
}

func (a *Agent) hBackupKeys(w http.ResponseWriter, r *http.Request) (any, error) {
	w.Header().Set("Cache-Control", "no-store")
	var req struct{ Password string }
	if err := readJSON(r, &req); err != nil {
		return nil, err
	}
	a.keyAccess.Lock()
	defer a.keyAccess.Unlock()
	s := a.st.get()
	if err := a.checkKeyPassword(s, req.Password); err != nil {
		return nil, err
	}
	if s.DeviceID == "" || s.ServerPin == "" || !strings.HasPrefix(s.Server, "https://") {
		return nil, errors.New("secure enrollment required")
	}
	code, err := sealBundle(keyBundle{s.Server, s.ServerPin, s.DeviceID, s.Identity, s.BoxKey}, req.Password)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	cl := a.newClient()
	if len(cl.Key) == 0 || len(s.identity()) == 0 || cl.DeviceID != s.DeviceID || cl.BaseURL != s.Server || client.PubKey(cl.Key) != client.PubKey(s.identity()) {
		return nil, errRestore
	}
	err = cl.Do(ctx, "PUT", "/api/v1/me/device/key-backup", map[string]string{"code": code, "identity_public": client.PubKey(s.identity()), "box_public": s.boxPub()}, nil)
	if err != nil {
		return nil, err
	}
	return ok(), nil
}

func (a *Agent) hRestoreKeys(w http.ResponseWriter, r *http.Request) (any, error) {
	w.Header().Set("Cache-Control", "no-store")
	var req struct{ Password, Code string }
	if err := readJSON(r, &req); err != nil {
		return nil, err
	}
	a.keyAccess.Lock()
	defer a.keyAccess.Unlock()
	if a.st.get().DeviceID != "" {
		return nil, errors.New("already registered")
	}
	b, err := openBundle(strings.TrimSpace(req.Code), req.Password)
	if err != nil {
		return nil, err
	}
	tmp := State{Identity: b.Identity, BoxKey: b.Box}
	cl := client.NewWithPin(b.Server, b.Pin)
	cl.DeviceID = b.ID
	cl.Key = tmp.identity()
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	if err = cl.Login(ctx); err != nil {
		return nil, err
	}
	var reply struct {
		Device struct {
			ID, DID, Name, Status, Level string
			Box                          string `json:"box_pubkey"`
		}
	}
	if err = cl.Do(ctx, "GET", "/api/v1/me/device", nil, &reply); err != nil {
		return nil, err
	}
	d := reply.Device
	if d.ID != b.ID || d.Box != tmp.boxPub() || d.Status != "active" {
		return nil, errRestore
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		return nil, err
	}
	a.st.mu.Lock()
	prev := a.st.s
	if prev.DeviceID != "" {
		a.st.mu.Unlock()
		return nil, errors.New("already registered")
	}
	st := &a.st.s
	st.Identity, st.BoxKey, st.KeyViewPasswordHash = b.Identity, b.Box, string(hash)
	st.DeviceID, st.DID, st.Name, st.Level, st.Status = d.ID, d.DID, d.Name, d.Level, d.Status
	st.Server, st.ServerPin = b.Server, b.Pin
	err = a.st.saveLocked()
	if err != nil {
		a.st.s = prev
	}
	a.st.mu.Unlock()
	if err != nil {
		return nil, err
	}
	a.mu.Lock()
	a.token = ""
	a.level = d.Level
	a.mu.Unlock()
	a.setStatus("connecting", "")
	a.nudge()
	return a.stateView(), nil
}
