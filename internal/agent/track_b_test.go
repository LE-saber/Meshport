package agent

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"encoding/json"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDefaultKind(t *testing.T) {
	desk := newTestAgent(t)
	if desk.opt.Kind != "monitor" {
		t.Fatalf("desktop default kind = %q, want monitor", desk.opt.Kind)
	}
	phone, err := New(Options{DataDir: t.TempDir(), Version: "test", Platform: "android"})
	if err != nil {
		t.Fatal(err)
	}
	defer phone.logs.Close()
	if phone.opt.Kind != "phone" {
		t.Fatalf("android default kind = %q, want phone", phone.opt.Kind)
	}
}

func TestMessageStoreRecallDeleteAndSearch(t *testing.T) {
	dir := t.TempDir()
	ms, err := openMessageStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	ms.add(&Message{ID: "m1", Peer: "p1", Out: true, Kind: "text", Text: "Hello World", TS: 10, Status: "sent"})
	ms.add(&Message{ID: "m2", Peer: "p1", Out: false, Kind: "file", File: &FileRef{TID: "x1", Name: "Report_Q4.pdf", Size: 123}, TS: 20, Status: "received"})
	ms.add(&Message{ID: "m3", Peer: "p2", Out: false, Kind: "text", Text: "secret hello note", TS: 30, Status: "received"})
	ms.add(&Message{ID: "m4", Peer: "p1", Out: true, Kind: "text", Text: "older hello", TS: 5, Status: "sent"})

	// Pagination and has_more
	items, hasMore := ms.query("p1", "", "", 0, 2)
	if len(items) != 2 || !hasMore || items[0].ID != "m1" || items[1].ID != "m2" {
		t.Fatalf("paged query = %+v, hasMore=%v", items, hasMore)
	}
	older, hasMore := ms.query("p1", "", "", 10, 2)
	if len(older) != 1 || hasMore || older[0].ID != "m4" {
		t.Fatalf("older query = %+v, hasMore=%v", older, hasMore)
	}

	// Case-insensitive search across all peers (peer == "")
	hits, _ := ms.query("", "HELLO", "", 0, 10)
	if len(hits) != 3 {
		t.Fatalf("all-peer search hits = %d, want 3", len(hits))
	}

	// File filter and filename search
	files, _ := ms.query("p1", "", "file", 0, 10)
	if len(files) != 1 || files[0].ID != "m2" {
		t.Fatalf("file filter = %+v", files)
	}
	fhits, _ := ms.query("p1", "report_q4", "", 0, 10)
	if len(fhits) != 1 || fhits[0].ID != "m2" {
		t.Fatalf("filename search = %+v", fhits)
	}

	// Recall wipes payload and persists cleanly after reload
	ms.update("m2", func(m *Message) {
		m.Recalled = true
		m.Text = ""
		m.File = nil
		m.Local = ""
	})
	ms.compact("p1")
	if ms.unreadTotal() != 1 { // only m3 remains unread
		t.Fatalf("unread after recalling m2 = %d, want 1", ms.unreadTotal())
	}
	files, _ = ms.query("p1", "", "file", 0, 10)
	if len(files) != 0 {
		t.Fatalf("recalled file still returned in kind=file: %+v", files)
	}
	ms2, err := openMessageStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	reloaded, ok := ms2.get("m2")
	if !ok || !reloaded.Recalled || reloaded.File != nil || reloaded.Text != "" {
		t.Fatalf("reloaded recalled msg = %+v (ok=%v)", reloaded, ok)
	}
	rawJSONL, err := os.ReadFile(ms2.file("p1"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(rawJSONL), "Report_Q4.pdf") {
		t.Fatalf("recalled payload leaked in compacted JSONL: %s", string(rawJSONL))
	}

	// Single delete removes message and persists
	peer, deleted := ms2.delete("m1")
	if !deleted || peer != "p1" {
		t.Fatalf("delete m1: deleted=%v peer=%q", deleted, peer)
	}
	ms3, err := openMessageStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := ms3.get("m1"); ok {
		t.Fatal("deleted message returned after reload")
	}
	if _, ok := ms3.get("m4"); !ok {
		t.Fatal("unrelated message missing after delete")
	}
}

func TestReadCipherRangeMatchesEncryptStream(t *testing.T) {
	for _, size := range []int64{0, 1, fileChunk - 1, fileChunk, fileChunk + 1, 3*fileChunk + 17} {
		key, nonce := newFileKey()
		fc, err := newFileCipher(&FileRef{Size: size, Key: key, Nonce: nonce})
		if err != nil {
			t.Fatal(err)
		}
		plain := make([]byte, size)
		_, _ = rand.Read(plain)
		var full bytes.Buffer
		if err := fc.encryptStream(bytes.NewReader(plain), func(_ int64, ct []byte) error {
			full.Write(ct)
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		want := full.Bytes()
		reader := bytes.NewReader(plain)

		// Read in chunk-aligned and mid-chunk ranges
		for _, step := range []int64{fileChunk + 16, 2*(fileChunk+16) + 7, 1337} {
			var got []byte
			buf := make([]byte, step)
			var off int64
			for off < int64(len(want)) {
				n, err := fc.readCipherRange(reader, off, step, buf)
				if err != nil && err != io.EOF {
					t.Fatalf("size %d step %d off %d: %v", size, step, off, err)
				}
				got = append(got, buf[:n]...)
				off += int64(n)
			}
			if !bytes.Equal(got, want) {
				t.Fatalf("size %d step %d: ciphertext mismatch (got %d, want %d)", size, step, len(got), len(want))
			}
		}
	}
}

func TestSafeZipPathAndZipDirectory(t *testing.T) {
	cases := map[string]struct {
		want string
		ok   bool
	}{
		"a/b.txt":             {"a/b.txt", true},
		"../../etc/passwd":    {"etc/passwd", true},
		`/abs/path/file.txt`:  {"abs/path/file.txt", true},
		`C:\dir\..\sub\x.bin`: {"dir/sub/x.bin", true},
		"../..":               {"", false},
		"/":                   {"", false},
		".":                   {"", false},
	}
	for in, tc := range cases {
		got, ok := safeZipPath(in)
		if got != tc.want || ok != tc.ok {
			t.Errorf("safeZipPath(%q) = (%q, %v), want (%q, %v)", in, got, ok, tc.want, tc.ok)
		}
	}

	src := t.TempDir()
	if err := os.MkdirAll(filepath.Join(src, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "root.txt"), []byte("hello"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "sub", "nested.txt"), []byte("world"), 0o644); err != nil {
		t.Fatal(err)
	}
	dst := filepath.Join(t.TempDir(), "archive.zip")
	if err := zipDirectory(src, dst); err != nil {
		t.Fatal(err)
	}
	zr, err := zip.OpenReader(dst)
	if err != nil {
		t.Fatal(err)
	}
	defer zr.Close()
	gotFiles := map[string]string{}
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(rc)
		rc.Close()
		gotFiles[f.Name] = string(b)
	}
	if gotFiles["root.txt"] != "hello" || gotFiles["sub/nested.txt"] != "world" || len(gotFiles) != 2 {
		t.Fatalf("zip contents = %+v", gotFiles)
	}
}

func TestRecallEnvelopeAuth(t *testing.T) {
	alice, bob, mallory := newTestAgent(t), newTestAgent(t), newTestAgent(t)
	alice.mu.Lock()
	alice.peers["bob"] = &Peer{ID: "bob", Name: "Bob", BoxPubKey: bob.st.get().boxPub()}
	alice.peers["mallory"] = &Peer{ID: "mallory", Name: "Mallory", BoxPubKey: mallory.st.get().boxPub()}
	alice.mu.Unlock()
	bob.mu.Lock()
	bob.peers["alice"] = &Peer{ID: "alice", Name: "Alice", BoxPubKey: alice.st.get().boxPub()}
	bob.peers["mallory"] = &Peer{ID: "mallory", Name: "Mallory", BoxPubKey: mallory.st.get().boxPub()}
	bob.mu.Unlock()

	bob.msgs.add(&Message{ID: "m_1", Peer: "alice", Out: false, Kind: "text", Text: "secret", TS: 100, Status: "received"})

	// Forged recall from mallory claiming to recall alice's message must be ignored.
	badBody, err := seal(&Envelope{V: 1, K: "recall", MID: "m_1", TS: 101}, bob.st.get().boxPub(), mallory.st.get().boxPriv())
	if err != nil {
		t.Fatal(err)
	}
	bob.onEnvelope(t.Context(), "mallory", badBody, "relay", "srv1", "auto", nil)
	if m, _ := bob.msgs.get("m_1"); m.Recalled || m.Text != "secret" {
		t.Fatalf("mallory recalled alice's message: %+v", m)
	}

	// Valid recall from alice wipes the message.
	goodBody, err := seal(&Envelope{V: 1, K: "recall", MID: "m_1", TS: 102}, bob.st.get().boxPub(), alice.st.get().boxPriv())
	if err != nil {
		t.Fatal(err)
	}
	bob.onEnvelope(t.Context(), "alice", goodBody, "relay", "srv2", "auto", nil)
	if m, _ := bob.msgs.get("m_1"); !m.Recalled || m.Text != "" {
		t.Fatalf("valid recall failed: %+v", m)
	}
}

func TestParseProxyTargetsAndLocalProbe(t *testing.T) {
	toml := `
serverAddr = "frp.example"
serverPort = 7000

[[proxies]]
name = "web"
type = "http"
localIP = "127.0.0.1"
localPort = 8080

[[proxies]]
name = "dns"
type = "udp"
localPort = 53
`
	targets := parseProxyTargets(toml)
	if targets["web"].typ != "http" || targets["web"].localIP != "127.0.0.1" || targets["web"].localPort != 8080 {
		t.Fatalf("web target = %+v", targets["web"])
	}
	if targets["dns"].typ != "udp" || targets["dns"].localIP != "127.0.0.1" || targets["dns"].localPort != 53 {
		t.Fatalf("dns target = %+v", targets["dns"])
	}

	a := newTestAgent(t)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			_ = c.Close()
		}
	}()
	p := a.frpc.probeTarget(addr)
	if !p.ok {
		t.Fatalf("expected live listener probe ok, got err=%q", p.err)
	}
	ln.Close()

	// Closed ephemeral port should fail a fresh probe
	ln2, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	deadAddr := ln2.Addr().String()
	ln2.Close()
	p2 := a.frpc.probeTarget(deadAddr)
	if p2.ok || p2.err == "" {
		t.Fatalf("expected closed port probe failure, got %+v", p2)
	}
}

func TestLocalAPITrackBEndpoints(t *testing.T) {
	a := newTestAgent(t)
	if err := a.Start(); err != nil {
		t.Fatal(err)
	}
	defer a.Stop()

	a.mu.Lock()
	a.peers["peer_1"] = &Peer{ID: "peer_1", Name: "Peer 1", BoxPubKey: ""}
	a.mu.Unlock()
	a.msgs.add(&Message{ID: "m_out", Peer: "peer_1", Out: true, Kind: "text", Text: "alpha message", TS: 100, Mode: "relay", Status: "sent"})
	a.msgs.add(&Message{ID: "m_file", Peer: "peer_1", Out: false, Kind: "file", File: &FileRef{TID: "x1", Name: "notes.txt", Size: 5}, TS: 200, Status: "received"})

	base := "http://" + a.Addr()
	do := func(method, path string, body io.Reader, ct string) *http.Response {
		req, _ := http.NewRequest(method, base+path, body)
		req.Header.Set("X-Meshport-Token", a.UIToken())
		if method != "GET" {
			req.Header.Set("X-Requested-With", "1")
		}
		if ct != "" {
			req.Header.Set("Content-Type", ct)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return resp
	}

	// GET /local/messages with search and kind=file
	resp := do("GET", "/local/messages?q=alpha", nil, "")
	var out struct {
		Items   []Message `json:"items"`
		HasMore bool      `json:"has_more"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&out)
	resp.Body.Close()
	if resp.StatusCode != 200 || len(out.Items) != 1 || out.Items[0].ID != "m_out" || out.HasMore {
		t.Fatalf("search response = %d %+v", resp.StatusCode, out)
	}

	resp = do("GET", "/local/messages?peer=peer_1&kind=file", nil, "")
	out.Items = nil
	_ = json.NewDecoder(resp.Body).Decode(&out)
	resp.Body.Close()
	if resp.StatusCode != 200 || len(out.Items) != 1 || out.Items[0].ID != "m_file" {
		t.Fatalf("kind=file response = %d %+v", resp.StatusCode, out)
	}

	// POST /local/messages/{id}/recall
	resp = do("POST", "/local/messages/m_out/recall", nil, "")
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("recall status = %d", resp.StatusCode)
	}
	if m, _ := a.msgs.get("m_out"); !m.Recalled || m.Text != "" {
		t.Fatalf("recalled msg = %+v", m)
	}

	// DELETE /local/messages/{id}
	resp = do("DELETE", "/local/messages/m_out", nil, "")
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("delete status = %d", resp.StatusCode)
	}
	resp = do("DELETE", "/local/messages/m_out", nil, "")
	resp.Body.Close()
	if resp.StatusCode != 404 {
		t.Fatalf("second delete status = %d, want 404", resp.StatusCode)
	}

	// POST /local/network-changed
	resp = do("POST", "/local/network-changed", nil, "")
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("network-changed status = %d", resp.StatusCode)
	}

	// POST /local/files/folder
	folder := filepath.Join(t.TempDir(), "myfolder")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(folder, "a.txt"), []byte("data"), 0o644)
	body, _ := json.Marshal(map[string]string{"peer": "peer_1", "path": folder, "mode": "relay"})
	resp = do("POST", "/local/files/folder", bytes.NewReader(body), "application/json")
	var sentMsg Message
	_ = json.NewDecoder(resp.Body).Decode(&sentMsg)
	resp.Body.Close()
	if resp.StatusCode != 200 || sentMsg.File == nil || sentMsg.File.Name != "myfolder.zip" {
		t.Fatalf("folder send = %d %+v", resp.StatusCode, sentMsg)
	}

	// Multipart folder upload with relative path + traversal attempt
	var mb bytes.Buffer
	mw := multipart.NewWriter(&mb)
	hdr := textproto.MIMEHeader{}
	hdr.Set("Content-Disposition", `form-data; name="files"; filename="../../safe_dir/doc.txt"`)
	part, err := mw.CreatePart(hdr)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = part.Write([]byte("zip content"))
	_ = mw.Close()
	resp = do("POST", "/local/files?peer=peer_1&mode=relay&folder=1", &mb, mw.FormDataContentType())
	var upOut struct {
		Items []Message `json:"items"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&upOut)
	resp.Body.Close()
	if resp.StatusCode != 200 || len(upOut.Items) != 1 || upOut.Items[0].File == nil || upOut.Items[0].File.Name != "safe_dir.zip" {
		t.Fatalf("multipart folder upload = %d %+v", resp.StatusCode, upOut)
	}
}
