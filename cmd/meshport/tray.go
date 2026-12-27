//go:build (linux && !android) || windows

package main

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/png"
	"math"
	"runtime"
	"sync"
	"time"

	"fyne.io/systray"

	"meshport/internal/agent"
)

type trayStrings struct {
	open, settings, hide, quit string
	labels                     map[string]string
}

var trayTexts = map[string]trayStrings{
	"en":    {"Open Meshport", "Settings", "Hide to tray", "Quit Meshport", map[string]string{"online": "Connected", "connecting": "Connecting…", "offline": "Offline", "pending": "Awaiting approval", "disabled": "Disabled", "setup": "Not set up"}},
	"zh-CN": {"打开主窗口", "设置", "隐藏到托盘", "退出 Meshport", map[string]string{"online": "已连接", "connecting": "连接中…", "offline": "离线", "pending": "等待批准", "disabled": "已停用", "setup": "未设置"}},
	"zh-TW": {"開啟主視窗", "設定", "隱藏到系統匣", "結束 Meshport", map[string]string{"online": "已連線", "connecting": "連線中…", "offline": "離線", "pending": "等待核准", "disabled": "已停用", "setup": "未設定"}},
}

func trayLabels(language string) trayStrings {
	if t, ok := trayTexts[language]; ok {
		return t
	}
	return trayTexts["en"]
}
func closeAppWindows(a *agent.Agent) {
	a.CloseWindows()
	closeOwnedWindows()
	time.Sleep(150 * time.Millisecond)
}
func runTray(a *agent.Agent, openUI, settings func()) {
	done := make(chan struct{})
	systray.Run(func() {
		systray.SetTitle("Meshport")
		systray.SetOnTapped(openUI)
		t := trayLabels(a.TrayLanguage())
		mStatus := systray.AddMenuItem(t.labels[a.Status()], "")
		mStatus.Disable()
		systray.AddSeparator()
		mOpen := systray.AddMenuItem(t.open, "")
		mSettings := systray.AddMenuItem(t.settings, "")
		mHide := systray.AddMenuItem(t.hide, "")
		systray.AddSeparator()
		mQuit := systray.AddMenuItem(t.quit, "")
		hide := func() { closeAppWindows(a) }
		setupTrayPopup(a, []func(){openUI, settings, hide, systray.Quit})
		go func() {
			tick := time.NewTicker(500 * time.Millisecond)
			defer tick.Stop()
			last := ""
			for {
				language, status := a.TrayLanguage(), a.Status()
				if last != language+":"+status {
					last = language + ":" + status
					l := trayLabels(language)
					mOpen.SetTitle(l.open)
					mSettings.SetTitle(l.settings)
					mHide.SetTitle(l.hide)
					mQuit.SetTitle(l.quit)
					mStatus.SetTitle(l.labels[status])
					systray.SetTooltip("Meshport · " + l.labels[status])
					systray.SetIcon(trayIcon(status))
				}
				select {
				case <-done:
					return
				case <-mOpen.ClickedCh:
					openUI()
				case <-mSettings.ClickedCh:
					settings()
				case <-mHide.ClickedCh:
					hide()
				case <-mQuit.ClickedCh:
					systray.Quit()
					return
				case <-tick.C:
				}
			}
		}()
	}, func() { close(done) })
}

var (
	iconMu    sync.Mutex
	iconCache = map[string][]byte{}
)

// Hex Gate flat logo geometry (64x64 master artboard, zero gradients/glow).
var (
	hexTealBack    = [][][2]float64{{{30.42, 10.11}, {12.25, 28.28}, {12.25, 20.60}}, {{51.75, 35.72}, {51.75, 43.40}, {33.58, 53.89}}}
	hexSilverBack  = [][][2]float64{{{33.58, 10.11}, {51.75, 20.60}, {51.75, 28.28}}, {{30.42, 53.89}, {12.25, 43.40}, {12.25, 35.72}}}
	hexSilverFront = [][][2]float64{{{39.73, 13.67}, {22.53, 30.87}, {17.23, 25.57}, {33.01, 9.78}}, {{24.27, 50.33}, {41.47, 33.13}, {46.77, 38.43}, {30.99, 54.22}}}
	hexTealFront   = [][][2]float64{{{38.43, 17.23}, {51.75, 30.54}, {51.75, 41.15}, {33.13, 22.53}}, {{25.57, 46.77}, {12.25, 33.46}, {12.25, 22.85}, {30.87, 41.47}}}
)

type hexPalette struct {
	bg, border, tealBack, silverBack, silverFront, tealFront [3]float64
	hasBorder                                                bool
}

func hexPaletteFor(key string) hexPalette {
	switch key {
	case "online":
		return hexPalette{
			bg:          [3]float64{0x15, 0x1A, 0x22},
			border:      [3]float64{0x28, 0x32, 0x40},
			hasBorder:   true,
			tealBack:    [3]float64{0x0D, 0x8A, 0x76},
			silverBack:  [3]float64{0xCB, 0xD5, 0xE1},
			silverFront: [3]float64{0xF1, 0xF5, 0xF9},
			tealFront:   [3]float64{0x14, 0xB8, 0x9A},
		}
	case "connecting":
		return hexPalette{
			bg:          [3]float64{0xC4, 0x78, 0x12},
			tealBack:    [3]float64{0xD9, 0x77, 0x06},
			silverBack:  [3]float64{0xE2, 0xE8, 0xF0},
			silverFront: [3]float64{0xFF, 0xFF, 0xFF},
			tealFront:   [3]float64{0xFD, 0xE6, 0x8A},
		}
	default:
		return hexPalette{
			bg:          [3]float64{0x58, 0x63, 0x70},
			tealBack:    [3]float64{0x64, 0x74, 0x8B},
			silverBack:  [3]float64{0xCB, 0xD5, 0xE1},
			silverFront: [3]float64{0xF1, 0xF5, 0xF9},
			tealFront:   [3]float64{0x94, 0xA3, 0xB8},
		}
	}
}

func sdPolygon(px, py float64, poly [][2]float64) float64 {
	dMin := 1e9
	inside := false
	n := len(poly)
	for i := 0; i < n; i++ {
		a := poly[i]
		b := poly[(i+1)%n]
		d := segDist(px, py, a[0], a[1], b[0], b[1])
		if d < dMin {
			dMin = d
		}
		if ((a[1] > py) != (b[1] > py)) && (px < a[0]+(py-a[1])*(b[0]-a[0])/(b[1]-a[1])) {
			inside = !inside
		}
	}
	if inside {
		return -dMin
	}
	return dMin
}

func sampleHexGate(px, py, aa float64, pal hexPalette) (r, g, b, aBg float64) {
	clamp01 := func(v float64) float64 {
		if v < 0 {
			return 0
		}
		if v > 1 {
			return 1
		}
		return v
	}
	dBox := sdRoundBox(px, py, 32, 32, 32, 32, 15.5)
	aBg = clamp01(0.5 - dBox/aa)
	if aBg <= 0 {
		return 0, 0, 0, 0
	}
	r, g, b = pal.bg[0], pal.bg[1], pal.bg[2]
	if pal.hasBorder {
		dRing := math.Abs(dBox+0.5) - 0.5
		if aRing := clamp01(0.5 - dRing/aa); aRing > 0 {
			r += (pal.border[0] - r) * aRing
			g += (pal.border[1] - g) * aRing
			b += (pal.border[2] - b) * aRing
		}
	}
	paintPolys := func(polys [][][2]float64, col [3]float64) {
		for _, poly := range polys {
			if d := sdPolygon(px, py, poly); d < aa {
				a := clamp01(0.5 - d/aa)
				r += (col[0] - r) * a
				g += (col[1] - g) * a
				b += (col[2] - b) * a
			}
		}
	}
	paintPolys(hexTealBack, pal.tealBack)
	paintPolys(hexSilverBack, pal.silverBack)
	paintPolys(hexSilverFront, pal.silverFront)
	paintPolys(hexTealFront, pal.tealFront)
	return r, g, b, aBg
}

// trayIcon renders the flat Meshport Hex Gate mark (charcoal + emerald-teal/silver
// when online, amber when connecting, muted slate otherwise): PNG on Linux,
// multi-size PNG-in-ICO container (16, 20, 24, 32, 48, 64) on Windows.
func trayIcon(status string) []byte {
	key := "offline"
	if status == "online" {
		key = "online"
	} else if status == "connecting" {
		key = "connecting"
	}
	iconMu.Lock()
	defer iconMu.Unlock()
	if b, ok := iconCache[key]; ok {
		return b
	}
	pal := hexPaletteFor(key)
	var b []byte
	if runtime.GOOS == "windows" {
		sizes := []int{16, 20, 24, 32, 48, 64}
		frames := make([][]byte, len(sizes))
		for i, s := range sizes {
			frames[i] = renderIcon(s, pal)
		}
		b = wrapMultiICO(frames, sizes)
	} else {
		b = renderIcon(64, pal)
	}
	iconCache[key] = b
	return b
}

func renderIcon(size int, pal hexPalette) []byte {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	scale := float64(size) / 64.0
	aa := 0.65 / scale
	clamp01 := func(v float64) float64 {
		if v < 0 {
			return 0
		}
		if v > 1 {
			return 1
		}
		return v
	}
	for y := 0; y < size; y++ {
		py := (float64(y) + 0.5) / scale
		for x := 0; x < size; x++ {
			px := (float64(x) + 0.5) / scale
			r, g, b, aBg := sampleHexGate(px, py, aa, pal)
			if aBg <= 0 {
				continue
			}
			img.SetNRGBA(x, y, color.NRGBA{
				R: uint8(math.Round(clamp01(r/255.0) * 255)),
				G: uint8(math.Round(clamp01(g/255.0) * 255)),
				B: uint8(math.Round(clamp01(b/255.0) * 255)),
				A: uint8(math.Round(aBg * 255)),
			})
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

func sdRoundBox(px, py, cx, cy, hw, hh, r float64) float64 {
	dx := math.Abs(px-cx) - hw + r
	dy := math.Abs(py-cy) - hh + r
	return math.Hypot(math.Max(dx, 0), math.Max(dy, 0)) + math.Min(math.Max(dx, dy), 0) - r
}

func segDist(px, py, ax, ay, bx, by float64) float64 {
	dx, dy := bx-ax, by-ay
	t := ((px-ax)*dx + (py-ay)*dy) / (dx*dx + dy*dy)
	t = math.Max(0, math.Min(1, t))
	return math.Hypot(px-(ax+t*dx), py-(ay+t*dy))
}

// wrapMultiICO packs multiple PNG frames into a single Windows Vista+ .ico.
func wrapMultiICO(frames [][]byte, sizes []int) []byte {
	var b bytes.Buffer
	_ = binary.Write(&b, binary.LittleEndian, []uint16{0, 1, uint16(len(frames))})
	offset := uint32(6 + 16*len(frames))
	for i, pngData := range frames {
		dim := byte(sizes[i])
		if sizes[i] >= 256 {
			dim = 0
		}
		b.Write([]byte{dim, dim, 0, 0})
		_ = binary.Write(&b, binary.LittleEndian, []uint16{1, 32})
		_ = binary.Write(&b, binary.LittleEndian, []uint32{uint32(len(pngData)), offset})
		offset += uint32(len(pngData))
	}
	for _, pngData := range frames {
		b.Write(pngData)
	}
	return b.Bytes()
}
