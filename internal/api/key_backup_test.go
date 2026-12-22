package api

import (
	"encoding/base64"
	"meshport/pkg/client"
	"meshport/pkg/enrollment"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRecoveryPermissions(t *testing.T) {
	e := newEnv(t)
	ts := httptest.NewTLSServer(e.srv.Handler())
	defer ts.Close()
	var inv struct{ Token string }
	e.must(e.admin.Do(e.ctx(), "POST", "/api/v1/admin/enroll-tokens", map[string]any{"level": "member", "uses": 1, "auto_approve": true}, &inv))
	c := client.NewWithPin(ts.URL, enrollment.Pin(ts.Certificate()))
	box := base64.StdEncoding.EncodeToString([]byte(strings.Repeat("a", 32)))
	_, err := c.Register(e.ctx(), client.RegisterRequest{Name: "backup", BoxPubKey: box, EnrollToken: inv.Token})
	e.must(err)
	e.must(c.Login(e.ctx()))
	path := "/api/v1/admin/devices/" + c.DeviceID + "/recovery"
	code := "mprestore1." + strings.Repeat("A", 300)
	req := map[string]string{"code": code, "box_public": box, "identity_public": client.PubKey(c.Key)}
	e.must(c.Do(e.ctx(), "PUT", "/api/v1/me/device/key-backup", req, nil))
	if c.Do(e.ctx(), "GET", path, nil, nil) == nil {
		t.Fatal("ordinary device read admin QR")
	}
	var out struct{ Code string }
	e.must(e.admin.Do(e.ctx(), "GET", path, nil, &out))
	if out.Code != code {
		t.Fatal("changed backup")
	}
	_, err = e.srv.db.Exec("UPDATE devices SET box_pubkey=? WHERE id=?", "rotated", c.DeviceID)
	e.must(err)
	e.expectErr(e.admin.Do(e.ctx(), "GET", path, nil, nil), 404, "not_found")
}
