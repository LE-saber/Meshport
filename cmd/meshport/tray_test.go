//go:build (linux && !android) || windows

package main

import "testing"

func TestTrayLanguages(t *testing.T) {
	for lang, want := range map[string]string{"zh-CN": "设置", "zh-TW": "設定", "en": "Settings", "": "Settings"} {
		s := trayLabels(lang)
		if s.settings != want || s.quit == "" || s.open == "" || s.hide == "" {
			t.Fatal(lang)
		}
		for _, k := range []string{"setup", "online", "offline", "connecting", "disabled", "pending"} {
			if s.labels[k] == "" {
				t.Fatal(lang, k)
			}
		}
	}
}
