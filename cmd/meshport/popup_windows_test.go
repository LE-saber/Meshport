package main

import "testing"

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
}
