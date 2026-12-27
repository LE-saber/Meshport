package api

import (
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"meshport/internal/auth"
	"meshport/internal/events"
	"meshport/internal/store"
	"meshport/pkg/client"
)

func TestTrackAMigrationAndModels(t *testing.T) {
	e := newEnv(t)
	if v := e.srv.db.SchemaVersion(); v < 5 {
		t.Fatalf("schema version = %d, want >= 5", v)
	}
	st := e.srv.db.Settings()
	if st.RelayMaxTotalMB != 10240 {
		t.Fatalf("RelayMaxTotalMB default = %d, want 10240", st.RelayMaxTotalMB)
	}
	bad := st
	bad.RelayMaxTotalMB = 0
	if err := bad.Validate(); err == nil {
		t.Fatal("expected RelayMaxTotalMB=0 to fail validation")
	}

	dev := e.device("backup-dev", "member")
	if _, err := e.srv.db.Exec(`UPDATE devices SET encrypted_backup='ciphertext-secret' WHERE id=?`, dev.DeviceID); err != nil {
		t.Fatal(err)
	}
	d, err := e.srv.db.DeviceByID(dev.DeviceID)
	if err != nil {
		t.Fatal(err)
	}
	if !d.HasKeyBackup {
		t.Fatal("expected HasKeyBackup=true")
	}
	_, body, _ := e.raw("GET", "/api/v1/admin/devices/"+dev.DeviceID, e.admin.Token, nil, nil)
	if strings.Contains(string(body), "ciphertext-secret") {
		t.Fatal("device response leaked encrypted_backup ciphertext")
	}
	if !strings.Contains(string(body), `"has_key_backup":true`) {
		t.Fatalf("expected has_key_backup:true in response: %s", body)
	}
}

func TestTrackALastSeenThrottle(t *testing.T) {
	e := newEnv(t)
	now := time.Now().Unix()
	if !shouldTouchLastSeen(e.srv.db, "ws", "ws_test1", now) {
		t.Fatal("first touch should succeed")
	}
	if shouldTouchLastSeen(e.srv.db, "ws", "ws_test1", now+30) {
		t.Fatal("second touch within 60s should be throttled")
	}
	if !shouldTouchLastSeen(e.srv.db, "ws", "ws_test1", now+60) {
		t.Fatal("touch at +60s should succeed")
	}
	sweepLastSeen(now + 400)
	if !shouldTouchLastSeen(e.srv.db, "ws", "ws_test1", now+65) {
		t.Fatal("entry should have been swept")
	}
}

func TestTrackATOTPReplayAndChallengeGuard(t *testing.T) {
	e := newEnv(t)
	var setup struct {
		Secret string `json:"secret"`
	}
	e.must(e.admin.Do(e.ctx(), "POST", "/api/v1/auth/mfa/setup", nil, &setup))
	code := auth.TOTPCode(setup.Secret, time.Now())
	e.must(e.admin.Do(e.ctx(), "POST", "/api/v1/auth/mfa/enable", map[string]string{"code": code}, nil))

	// First login with current step succeeds and records last_totp_step.
	e.login("admin", "admin-password-1", code)

	// Replaying the exact same code within the same 30s step must fail.
	c := client.New(e.ts.URL)
	e.expectErr(c.Do(e.ctx(), "POST", "/api/v1/auth/login", map[string]string{
		"username": "admin", "password": "admin-password-1", "totp": code,
	}, nil), 401, "invalid_mfa")

	// Next step succeeds.
	nextCode := auth.TOTPCode(setup.Secret, time.Now().Add(30*time.Second))
	if nextCode != code {
		e.login("admin", "admin-password-1", nextCode)
	}

	// Challenge endpoint enforces loginGuard.
	e.srv.acl.Block("127.0.0.1", time.Minute)
	e.expectErr(c.Do(e.ctx(), "POST", "/api/v1/devices/auth/challenge", map[string]string{
		"device_id": "dev_missing",
	}, nil), 429, "too_many_attempts")
	e.srv.acl.Unblock("127.0.0.1")
}

func TestTrackAACLSubjectBlocksAndSweep(t *testing.T) {
	acl := newACL(nil)
	if acl.SubjectBlocked("user:alice") {
		t.Fatal("should not be blocked initially")
	}
	if acl.RecordSubjectFail("user:alice", 3, time.Minute, time.Minute) {
		t.Fatal("1st fail should not block")
	}
	if acl.RecordSubjectFail("user:alice", 3, time.Minute, time.Minute) {
		t.Fatal("2nd fail should not block")
	}
	if !acl.RecordSubjectFail("user:alice", 3, time.Minute, time.Minute) {
		t.Fatal("3rd fail should block")
	}
	if !acl.SubjectBlocked("user:alice") {
		t.Fatal("alice should be blocked")
	}
	acl.ClearSubjectFail("user:alice")
	if acl.SubjectBlocked("user:alice") {
		t.Fatal("alice should be unblocked after clear")
	}

	acl.temp["198.51.100.1"] = time.Now().Add(-time.Second)
	acl.subjects["user:stale"] = subjectFailState{
		fails: []time.Time{time.Now().Add(-time.Hour)},
		until: time.Now().Add(-time.Second),
	}
	acl.SweepExpired()
	if len(acl.temp) != 0 || len(acl.subjects) != 0 {
		t.Fatalf("expected sweep to clear expired entries, temp=%d subjects=%d", len(acl.temp), len(acl.subjects))
	}
}

func TestTrackASecuritySessionsAndLogins(t *testing.T) {
	e := newEnv(t)
	dev := e.device("sess-dev", "member")
	e.srv.acl.RecordSubjectFail("user:bob", 1, time.Minute, 10*time.Minute)

	var logins struct {
		TempBlocks []map[string]any `json:"temp_blocks"`
	}
	e.must(e.admin.Do(e.ctx(), "GET", "/api/v1/admin/security/logins", nil, &logins))
	foundSubj := false
	for _, b := range logins.TempBlocks {
		if b["kind"] == "subject" && b["subject"] == "user:bob" {
			foundSubj = true
		}
	}
	if !foundSubj {
		t.Fatalf("expected user:bob in temp_blocks, got %v", logins.TempBlocks)
	}
	e.must(e.admin.Do(e.ctx(), "POST", "/api/v1/admin/security/unblock", map[string]string{"subject": "user:bob"}, nil))
	if e.srv.acl.SubjectBlocked("user:bob") {
		t.Fatal("expected user:bob to be unblocked")
	}

	var sessions struct {
		Items []map[string]any `json:"items"`
	}
	e.must(e.admin.Do(e.ctx(), "GET", "/api/v1/admin/security/sessions", nil, &sessions))
	var webID, devTokID string
	for _, it := range sessions.Items {
		if it["kind"] == "web" && it["current"] == true {
			webID, _ = it["id"].(string)
		}
		if it["kind"] == "device" && it["subject_id"] == dev.DeviceID {
			devTokID, _ = it["id"].(string)
		}
	}
	if webID == "" || devTokID == "" {
		t.Fatalf("expected both web and device sessions, got %v", sessions.Items)
	}

	e.must(e.admin.Do(e.ctx(), "DELETE", "/api/v1/admin/security/sessions/device/"+devTokID, nil, nil))
	e.expectErr(dev.Do(e.ctx(), "GET", "/api/v1/me/device", nil, nil), 401, "unauthorized")

	// Create a second web session and revoke it.
	op := e.createUser("op-sess", "operator")
	e.must(e.admin.Do(e.ctx(), "GET", "/api/v1/admin/security/sessions", nil, &sessions))
	var opSessID string
	for _, it := range sessions.Items {
		if it["kind"] == "web" && it["subject"] == "op-sess" {
			opSessID, _ = it["id"].(string)
		}
	}
	if opSessID == "" {
		t.Fatal("expected operator web session")
	}
	e.must(e.admin.Do(e.ctx(), "DELETE", "/api/v1/admin/security/sessions/web/"+opSessID, nil, nil))
	e.expectErr(op.Do(e.ctx(), "GET", "/api/v1/auth/me", nil, nil), 401, "unauthorized")
}

func TestTrackAWebhookSSRFAndDeliveries(t *testing.T) {
	e := newEnv(t)

	// SSRF checks with webhookAllowPrivate == false.
	old := webhookAllowPrivate
	webhookAllowPrivate = false
	defer func() { webhookAllowPrivate = old }()

	for _, ip := range []string{"127.0.0.1", "10.0.0.1", "172.16.0.5", "192.168.1.10", "169.254.169.254", "0.0.0.0", "::1", "fc00::1", "224.0.0.1"} {
		if !isBlockedWebhookIP(net.ParseIP(ip)) {
			t.Fatalf("expected %s to be blocked", ip)
		}
	}
	if isBlockedWebhookIP(net.ParseIP("93.184.216.34")) {
		t.Fatal("expected public IP to be allowed")
	}
	e.expectErr(e.admin.Do(e.ctx(), "POST", "/api/v1/admin/system/webhooks", map[string]any{
		"url": "http://127.0.0.1:9999/hook",
	}, nil), 400, "bad_request")
	e.expectErr(e.admin.Do(e.ctx(), "POST", "/api/v1/admin/system/webhooks", map[string]any{
		"url": "http://localhost:9999/hook",
	}, nil), 400, "bad_request")

	// Enable private hook for httptest delivery history + alert threshold test.
	webhookAllowPrivate = true
	statusCode := 200
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(statusCode)
	}))
	defer srv.Close()

	var wh struct {
		ID     string `json:"id"`
		Secret string `json:"secret"`
	}
	e.must(e.admin.Do(e.ctx(), "POST", "/api/v1/admin/system/webhooks", map[string]any{"url": srv.URL}, &wh))
	if _, err := e.srv.deliver(wh.ID, srv.URL, wh.Secret, events.Event{Type: "webhook.test", Time: time.Now().UTC()}); err != nil {
		t.Fatalf("expected success delivery: %v", err)
	}

	// Simulate 49 prior failures, then 50th failure raises alert.
	statusCode = 500
	if _, err := e.srv.db.Exec(`UPDATE webhooks SET fail_count=49 WHERE id=?`, wh.ID); err != nil {
		t.Fatal(err)
	}
	_, _ = e.srv.deliver(wh.ID, srv.URL, wh.Secret, events.Event{Type: "webhook.test", Time: time.Now().UTC()})
	if n := e.srv.db.Count(`SELECT COUNT(*) FROM alerts WHERE dedup_key=? AND status='open'`, "webhook-disabled:"+wh.ID); n != 1 {
		t.Fatalf("expected 1 webhook-disabled alert at fail_count=50, got %d", n)
	}

	var dels struct {
		Items []map[string]any `json:"items"`
	}
	e.must(e.admin.Do(e.ctx(), "GET", "/api/v1/admin/system/webhooks/"+wh.ID+"/deliveries", nil, &dels))
	if len(dels.Items) != 2 {
		t.Fatalf("expected 2 delivery records, got %d", len(dels.Items))
	}

	// Verify pruning to 200 records per webhook.
	tx, _ := e.srv.db.Begin()
	for i := 0; i < 205; i++ {
		_, _ = tx.Exec(`INSERT INTO webhook_deliveries (webhook_id, event_type, status, error, duration_ms, created_at) VALUES (?,?,?,?,?,?)`,
			wh.ID, "evt.bulk", 200, "", 1, store.Now())
	}
	_ = tx.Commit()
	e.srv.recordWebhookDelivery(wh.ID, "evt.last", 200, "", 2)
	if cnt := e.srv.db.Count(`SELECT COUNT(*) FROM webhook_deliveries WHERE webhook_id=?`, wh.ID); cnt != 200 {
		t.Fatalf("expected deliveries pruned to 200, got %d", cnt)
	}
}

func TestTrackADashboardPortAndDBStatusCache(t *testing.T) {
	e := newEnv(t)

	// Managed frps port allocation avoids existing node ports.
	if _, err := e.srv.db.Exec(`INSERT INTO frps_nodes (id, name, public_addr, bind_port, dashboard_addr, plugin_token, managed, enabled, status, created_at)
		VALUES ('frps_1', 'n1', '1.2.3.4', 7000, '127.0.0.1:7500', 'tok1', 1, 1, 'unknown', ?)`, store.Now()); err != nil {
		t.Fatal(err)
	}
	p := nextDashboardPort(e.srv.db, "")
	if p == 7500 {
		t.Fatalf("expected port != 7500, got %d", p)
	}

	// hDBStatus caches counts for 15s unless ?check=1 is supplied.
	var first, cached, fresh struct {
		Rows      map[string]int `json:"rows"`
		Integrity string         `json:"integrity"`
	}
	e.must(e.admin.Do(e.ctx(), "GET", "/api/v1/admin/system/db", nil, &first))
	e.device("cache-dev", "guest")
	e.must(e.admin.Do(e.ctx(), "GET", "/api/v1/admin/system/db", nil, &cached))
	if cached.Rows["devices"] != first.Rows["devices"] {
		t.Fatalf("expected cached devices count %d, got %d", first.Rows["devices"], cached.Rows["devices"])
	}
	e.must(e.admin.Do(e.ctx(), "GET", "/api/v1/admin/system/db?check=1", nil, &fresh))
	if fresh.Integrity != "ok" || fresh.Rows["devices"] != first.Rows["devices"]+1 {
		t.Fatalf("expected fresh devices count %d with ok integrity, got %+v", first.Rows["devices"]+1, fresh)
	}

	// cleanExpiredFiles removes expired DB rows and blobs.
	fid := "file_expired_test"
	if err := os.MkdirAll(e.srv.filesDir(), 0o700); err != nil {
		t.Fatal(err)
	}
	fp := filepath.Join(e.srv.filesDir(), fid)
	if err := os.WriteFile(fp, []byte("bye"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := e.srv.db.Exec(`INSERT INTO files (id, from_id, to_id, name, size, status, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)`,
		fid, "a", "b", "x.bin", 3, "ready", time.Now().Add(-2*time.Hour).Unix(), time.Now().Add(-time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	e.srv.cleanExpiredFiles()
	if e.srv.db.Count(`SELECT COUNT(*) FROM files WHERE id=?`, fid) != 0 {
		t.Fatal("expected expired file row to be removed")
	}
	if _, err := os.Stat(fp); !os.IsNotExist(err) {
		t.Fatalf("expected expired file blob to be deleted, err=%v", err)
	}
}

func TestTrackAGroupedCounts(t *testing.T) {
	e := newEnv(t)
	e.device("d1", "member")
	e.device("d2", "admin")

	var devs struct {
		Counts map[string]int `json:"counts"`
	}
	e.must(e.admin.Do(e.ctx(), "GET", "/api/v1/admin/devices", nil, &devs))
	if devs.Counts["all"] != 2 || devs.Counts["offline"] != 2 {
		t.Fatalf("unexpected device counts: %v", devs.Counts)
	}

	var users struct {
		Items []struct {
			Username string         `json:"username"`
			Devices  int            `json:"devices"`
			Levels   map[string]int `json:"levels"`
		} `json:"items"`
	}
	e.must(e.admin.Do(e.ctx(), "GET", "/api/v1/admin/users", nil, &users))
	if len(users.Items) == 0 {
		t.Fatal("expected at least 1 user")
	}

	// Ensure nodes grouped counts work.
	if _, err := e.srv.db.Exec(`INSERT INTO frps_nodes (id, name, public_addr, bind_port, plugin_token, managed, enabled, status, created_at)
		VALUES ('frps_cnt', 'ncnt', '203.0.113.10', 7000, 'tok_cnt', 0, 1, 'online', ?)`, store.Now()); err != nil {
		t.Fatal(err)
	}
	var nodes struct {
		Items []struct {
			ID       string `json:"id"`
			Mappings int    `json:"mappings"`
			Online   int    `json:"mappings_online"`
			Clients  int    `json:"frpc_clients"`
		} `json:"items"`
	}
	e.must(e.admin.Do(e.ctx(), "GET", "/api/v1/admin/frp/nodes", nil, &nodes))
	if len(nodes.Items) != 1 || nodes.Items[0].ID != "frps_cnt" {
		t.Fatalf("unexpected nodes: %+v", nodes.Items)
	}
	_ = fmt.Sprint(nodes.Items)
}
