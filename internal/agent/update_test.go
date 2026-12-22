package agent

import "testing"

func TestVerifiedUpdateLink(t *testing.T) {
	const old = "2026.12.22-astra.2"
	const next = "2026.12.22-astra.10"
	const name = "meshport-android-" + next + "-universal.apk"
	const url = "https://github.com/LE-saber/Meshport/releases/download/v" + next + "/" + name
	items := []publicRelease{{Tag: "v" + next, Assets: []releaseAsset{{name, url}}}}
	if selectUpdate(items, old, "android", "arm64").URL != url {
		t.Fatal("update missing")
	}
	if selectUpdate(items, next, "android", "arm64").URL != "" || selectUpdate(items, old, "windows", "amd64").URL != "" {
		t.Fatal("wrong platform/version")
	}
	items[0].Draft = true
	if selectUpdate(items, old, "android", "arm64").URL != "" {
		t.Fatal("draft offered")
	}
	items[0].Draft = false
	items[0].Assets[0].URL = "https://other.invalid/" + name
	if selectUpdate(items, old, "android", "arm64").URL != "" {
		t.Fatal("external site")
	}
}
