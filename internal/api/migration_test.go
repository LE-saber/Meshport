package api

import (
	"meshport/pkg/client"
	"meshport/pkg/enrollment"
	"net/http/httptest"
	"testing"
)

func TestAndroidMigration(t *testing.T) {
	e := newEnv(t)
	old := client.New(e.ts.URL)
	orig, err := old.Register(e.ctx(), client.RegisterRequest{Name: "original", OS: "Android 14", Kind: "phone", EnrollToken: e.enrollToken("member", "", true)})
	e.must(err)
	e.must(old.Login(e.ctx()))
	ts := httptest.NewTLSServer(e.srv.Handler())
	defer ts.Close()
	e.srv.cfg.EnrollmentURL = ts.URL
	e.srv.enrollmentPin = enrollment.Pin(ts.Certificate())
	path := "/api/v1/admin/devices/" + orig.ID + "/migration"
	var r struct{ Code string }
	issue := func(pass string) error {
		return e.admin.Do(e.ctx(), "POST", path, map[string]string{"password": pass, "did": orig.DID}, &r)
	}
	e.expectErr(issue("incorrect"), 403, "forbidden")
	e.must(issue("admin-password-1"))
	first, err := enrollment.Parse(r.Code)
	e.must(err)
	e.must(issue("admin-password-1"))
	i, err := enrollment.Parse(r.Code)
	e.must(err)
	next := client.NewWithPin(i.Server, i.Pin)
	req := client.RegisterRequest{Name: "new", OS: "Android 15", Kind: "phone", BoxPubKey: client.PubKey(client.NewIdentity()), EnrollToken: first.Token}
	_, err = next.Register(e.ctx(), req)
	e.expectErr(err, 401, "invalid_enroll_token")
	req.EnrollToken = i.Token
	_, err = client.New(e.ts.URL).Register(e.ctx(), req)
	e.expectErr(err, 403, "forbidden")
	d, err := next.Register(e.ctx(), req)
	e.must(err)
	if d.ID != orig.ID || d.DID != orig.DID || d.Level != orig.Level || d.Name != orig.Name {
		t.Fatal("record changed")
	}
	e.must(next.Login(e.ctx()))
	e.expectErr(old.Do(e.ctx(), "GET", "/api/v1/me/device", nil, nil), 401, "unauthorized")
	e.expectErr(old.Login(e.ctx()), 401, "invalid_signature")
	_, err = client.NewWithPin(i.Server, i.Pin).Register(e.ctx(), req)
	e.expectErr(err, 401, "invalid_enroll_token")
}
