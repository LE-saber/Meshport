package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestTrayInputAndPlacement(t *testing.T) {
	p := popupState{width: 382, row: 60}
	for index := 1; index <= 4; index++ {
		if p.hit(uintptr((index*60+50)<<16|100)) != index {
			t.Fatal("wrong click row", index)
		}
	}
	if p.hit(0) != 0 || p.hit(50<<16|4) != 0 || p.hit(140<<16|390) != 0 {
		t.Fatal("non-actionable margin")
	}
	x, y := placePopup(1970, 1010, 382, 340, 10, trayRect{0, 0, 2560, 1380}, trayRect{2128, 1237, 2421, 1380})
	if y+340 > 1227 || x < 0 {
		t.Fatal("under tray island", x, y)
	}
	x, y = placePopup(-350, 80, 300, 272, 8, trayRect{-1080, 0, 0, 600}, trayRect{-310, 0, 0, 115})
	if y < 123 || x >= 0 {
		t.Fatal("top drawer on left monitor", x, y)
	}
	// No overflow overlap keeps clamped coordinates.
	x, y = placePopup(5000, 5000, 300, 272, 8, trayRect{0, 0, 1920, 1080}, trayRect{})
	if x != 1620 || y != 808 {
		t.Fatal("unexpected clamped position", x, y)
	}
	// Overflow spans top & bottom, forces horizontal dodge to the left.
	x, y = placePopup(900, 300, 300, 272, 10, trayRect{0, 0, 1280, 720}, trayRect{880, 0, 1280, 720})
	if x+300 > 870 {
		t.Fatal("expected horizontal dodge left of overflow", x, y)
	}
}

func TestContrastFallback(t *testing.T) {
	if got := ensureContrast("#142943", "#ffffff", "#edf6ff"); got != "#142943" {
		t.Fatalf("readable dark ink should be preserved, got %s", got)
	}
	if got := ensureContrast("#e0e4e8", "#ffffff", "#edf6ff"); got != "#142943" {
		t.Fatalf("low-contrast light ink on light bg should fall back to dark, got %s", got)
	}
	if got := ensureContrast("#1e293b", "#0f172a", "#111827"); got != "#f2f5fa" {
		t.Fatalf("low-contrast dark ink on dark bg should fall back to light, got %s", got)
	}
	if got := ensureContrast("invalid", "#0f172a", "#111827"); got != "#f2f5fa" {
		t.Fatalf("invalid fg hex should safely fall back, got %s", got)
	}
	if contrastRatio("#000000", "#ffffff") < 20.9 {
		t.Fatalf("expected ~21:1 black/white contrast, got %.2f", contrastRatio("#000000", "#ffffff"))
	}
}

func TestHeaderSplit(t *testing.T) {
	// Both fit cleanly without clamping.
	tr, sl := headerSplit(64, 282, 60, 120, 10)
	if tr != 124 || sl != 134 {
		t.Fatalf("unexpected fit split: titleRight=%d statusLeft=%d", tr, sl)
	}
	// Long status string reserves at least ~60% for status.
	tr, sl = headerSplit(64, 264, 120, 160, 10)
	if tr > 64+80 {
		t.Fatalf("title exceeded 40%% cap: titleRight=%d", tr)
	}
	if 264-sl < 110 {
		t.Fatalf("status got too little space: statusLeft=%d right=264", sl)
	}
	if sl < tr {
		t.Fatalf("title and status overlap: titleRight=%d statusLeft=%d", tr, sl)
	}
}

func TestSanitizeToastText(t *testing.T) {
	got := sanitizeToastText("Hello\x00\x07 <Meshport> & \"team\"\nline2")
	want := "Hello <Meshport> & \"team\"\nline2"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestCreateShortcut(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	lnk := filepath.Join(t.TempDir(), "Meshport.lnk")
	if err := createShortcut(lnk, exe, appUserModelID); err != nil {
		t.Fatalf("createShortcut failed: %v", err)
	}
	st, err := os.Stat(lnk)
	if err != nil || st.Size() == 0 {
		t.Fatalf("expected non-empty shortcut file, err=%v size=%v", err, st)
	}
}
