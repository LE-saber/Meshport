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
					systray.SetIcon(trayIcon(status == "online"))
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
	iconCache = map[bool][]byte{}
)

// trayIcon renders the Meshport mark (blue when online, grey otherwise):
// PNG on Linux, a PNG-in-ICO container on Windows.
func trayIcon(online bool) []byte {
	iconMu.Lock()
	defer iconMu.Unlock()
	if b, ok := iconCache[online]; ok {
		return b
	}
	bg := color.RGBA{0x2f, 0x6f, 0xed, 0xff}
	if !online {
		bg = color.RGBA{0x7a, 0x84, 0x99, 0xff}
	}
	b := renderIcon(64, bg)
	if runtime.GOOS == "windows" {
		b = wrapICO(b, 64)
	}
	iconCache[online] = b
	return b
}

func renderIcon(size int, bg color.RGBA) []byte {
	img := image.NewRGBA(image.Rect(0, 0, size, size))
	s := float64(size) / 64
	white := color.RGBA{0xff, 0xff, 0xff, 0xff}
	nodes := [][2]float64{{18, 44}, {32, 20}, {46, 44}}
	edges := [][2]int{{0, 1}, {1, 2}, {0, 2}}
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			px, py := (float64(x)+0.5)/s, (float64(y)+0.5)/s
			if !inRoundRect(px, py, 64, 14) {
				continue
			}
			c := bg
			for _, e := range edges {
				a, b := nodes[e[0]], nodes[e[1]]
				if segDist(px, py, a[0], a[1], b[0], b[1]) <= 2.2 {
					c = white
				}
			}
			for _, n := range nodes {
				if math.Hypot(px-n[0], py-n[1]) <= 6 {
					c = white
				}
			}
			img.SetRGBA(x, y, c)
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

func inRoundRect(x, y, size, r float64) bool {
	cx := math.Max(r, math.Min(size-r, x))
	cy := math.Max(r, math.Min(size-r, y))
	return math.Hypot(x-cx, y-cy) <= r
}

func segDist(px, py, ax, ay, bx, by float64) float64 {
	dx, dy := bx-ax, by-ay
	t := ((px-ax)*dx + (py-ay)*dy) / (dx*dx + dy*dy)
	t = math.Max(0, math.Min(1, t))
	return math.Hypot(px-(ax+t*dx), py-(ay+t*dy))
}

// wrapICO puts one PNG image into an .ico container (Windows Vista+).
func wrapICO(pngData []byte, size int) []byte {
	var b bytes.Buffer
	_ = binary.Write(&b, binary.LittleEndian, []uint16{0, 1, 1})
	dim := byte(size)
	if size >= 256 {
		dim = 0
	}
	b.Write([]byte{dim, dim, 0, 0})
	_ = binary.Write(&b, binary.LittleEndian, []uint16{1, 32})
	_ = binary.Write(&b, binary.LittleEndian, []uint32{uint32(len(pngData)), 22})
	b.Write(pngData)
	return b.Bytes()
}
