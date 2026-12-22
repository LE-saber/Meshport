package agent

import (
	"bytes"
	"strings"
	"testing"
)

func TestAppearanceLocalOnly(t *testing.T) {
	a := newTestAgent(t)
	const url = "/local/appearance"
	v := Appearance{BG: "black", Custom: "#123456", Large: true, Colors: strings.Fields(strings.Repeat("#abcdef ", 14))}
	if keyRequest(a, "PUT", url, v, false).Code != 401 {
		t.Fatal("unauthorized write")
	}
	if w := keyRequest(a, "PUT", url, v, true); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	if !a.TrayAppearance().Large {
		t.Fatal("missing tray preference")
	}
	if w := keyRequest(a, "GET", url, nil, true); w.Code != 200 || !bytes.Contains(w.Body.Bytes(), []byte("#123456")) {
		t.Fatal("reload")
	}
	v.Colors[0] = "url(https://example.org)"
	if keyRequest(a, "PUT", url, v, true).Code != 400 {
		t.Fatal("invalid color accepted")
	}
	v.Colors[0] = "#abcdef"
	v.Photo = "data:image/svg+xml,<svg/>"
	if keyRequest(a, "PUT", url, v, true).Code != 400 {
		t.Fatal("invalid image accepted")
	}
}
