package main

import (
	"strconv"
	"sync"
	"unsafe"

	"fyne.io/systray"
	"golang.org/x/sys/windows"
	"meshport/internal/agent"
)

var (
	appProcesses  sync.Map
	user32        = windows.NewLazySystemDLL("user32.dll")
	gdi           = windows.NewLazySystemDLL("gdi32.dll")
	postMessage   = user32.NewProc("PostMessageW")
	closeCallback = windows.NewCallback(func(hwnd windows.HWND, _ uintptr) uintptr {
		var pid uint32
		if _, err := windows.GetWindowThreadProcessId(hwnd, &pid); err == nil && windows.IsWindowVisible(hwnd) {
			if _, owned := appProcesses.Load(pid); owned {
				postMessage.Call(uintptr(hwnd), 0x0010, 0, 0)
			}
		}
		return 1
	})
)

func closeOwnedWindows() { _ = windows.EnumWindows(closeCallback, nil) }

// Only accessed by the tray window's message loop. The system menu cannot
// follow application typography, so draw the small Windows popup ourselves.
type trayRect struct{ Left, Top, Right, Bottom int32 }
type popupState struct {
	hwnd, prev, font           uintptr
	row, width, hover, pressed int
	online                     bool
	lines                      []string
	actions                    []func()
	colors                     []string
}

var popup popupState

func colorRef(hex string) uintptr {
	c, _ := strconv.ParseUint(hex[1:], 16, 32)
	return uintptr((c&255)<<16 | c&0xff00 | c>>16)
}
func (p *popupState) hit(l uintptr) int {
	x, y := int(int16(l)), int(int16(l>>16))
	if x < p.row/5 || x >= p.width-p.row/5 || y < p.row+p.row/3 {
		return 0
	}
	n := (y - p.row/3) / p.row
	if n < 1 || n > 4 {
		return 0
	}
	return n
}

func (p *popupState) draw() {
	dc, _, _ := user32.NewProc("GetDC").Call(p.hwnd)
	if dc == 0 {
		return
	}
	defer user32.NewProc("ReleaseDC").Call(p.hwnd, dc)
	w, r := p.width, p.row
	height := 5*r + 2*(r/3)
	buf, _, _ := gdi.NewProc("CreateCompatibleDC").Call(dc)
	bitmap, _, _ := gdi.NewProc("CreateCompatibleBitmap").Call(dc, uintptr(w), uintptr(height))
	oldBmp, _, _ := gdi.NewProc("SelectObject").Call(buf, bitmap)
	defer gdi.NewProc("DeleteDC").Call(buf)
	defer gdi.NewProc("DeleteObject").Call(bitmap)
	defer gdi.NewProc("SelectObject").Call(buf, oldBmp)
	old, _, _ := gdi.NewProc("SelectObject").Call(buf, p.font)
	defer gdi.NewProc("SelectObject").Call(buf, old)
	gdi.NewProc("SetBkMode").Call(buf, 1)
	c := p.colors
	paint := func(x, y, right, bottom, radius int, color string) {
		brush, _, _ := gdi.NewProc("CreateSolidBrush").Call(colorRef(color))
		prev, _, _ := gdi.NewProc("SelectObject").Call(buf, brush)
		none, _, _ := gdi.NewProc("GetStockObject").Call(8)
		pen, _, _ := gdi.NewProc("SelectObject").Call(buf, none)
		gdi.NewProc("RoundRect").Call(buf, uintptr(x), uintptr(y), uintptr(right+1), uintptr(bottom+1), uintptr(radius), uintptr(radius))
		gdi.NewProc("SelectObject").Call(buf, pen)
		gdi.NewProc("SelectObject").Call(buf, prev)
		gdi.NewProc("DeleteObject").Call(brush)
	}
	label := func(s string, x, y, right int, color string, flags uintptr) {
		box := trayRect{int32(x), int32(y), int32(right), int32(y + r)}
		str, _ := windows.UTF16PtrFromString(s)
		gdi.NewProc("SetTextColor").Call(buf, colorRef(color))
		user32.NewProc("DrawTextW").Call(buf, uintptr(unsafe.Pointer(str)), ^uintptr(0), uintptr(unsafe.Pointer(&box)), 0x8824|flags)
	}
	paint(0, 0, w, height, 1, c[8])
	paint(1, 1, w-1, height-1, r*4/5, c[4])
	paint(1, 1, w-1, r, r*4/5, c[1])
	// Subtle tint, from surface to panel. No desktop pixels are sampled.
	a, b := colorRef(c[1]), colorRef(c[4])
	for j := r / 2; j < height-r/2; j++ {
		var color uintptr
		for shift := uint(0); shift <= 16; shift += 8 {
			color |= (((a>>shift&255)*uintptr(height-r/2-j) + (b>>shift&255)*uintptr(j-r/2)) / uintptr(height-r)) << shift
		}
		pen, _, _ := gdi.NewProc("CreatePen").Call(0, 1, color)
		prev, _, _ := gdi.NewProc("SelectObject").Call(buf, pen)
		gdi.NewProc("MoveToEx").Call(buf, 2, uintptr(j), 0)
		gdi.NewProc("LineTo").Call(buf, uintptr(w-2), uintptr(j))
		gdi.NewProc("SelectObject").Call(buf, prev)
		gdi.NewProc("DeleteObject").Call(pen)
	}
	x, y := r/2, r/4
	paint(x, y, x+r*2/3, y+r*2/3, r/3, "#316ff1")
	lines := func(color string, points ...int) {
		pen, _, _ := gdi.NewProc("CreatePen").Call(0, uintptr(max(2, r/24)), colorRef(color))
		prev, _, _ := gdi.NewProc("SelectObject").Call(buf, pen)
		gdi.NewProc("MoveToEx").Call(buf, uintptr(points[0]), uintptr(points[1]), 0)
		for n := 2; n < len(points); n += 2 {
			gdi.NewProc("LineTo").Call(buf, uintptr(points[n]), uintptr(points[n+1]))
		}
		gdi.NewProc("SelectObject").Call(buf, prev)
		gdi.NewProc("DeleteObject").Call(pen)
	}
	x += r / 3
	y += r / 3
	tri := []int{x, y - r/6, x - r/6, y + r/8, x + r/6, y + r/8, x, y - r/6}
	lines("#ffffff", tri...)
	for k := 0; k < 6; k += 2 {
		a, b := tri[k], tri[k+1]
		paint(a-r/17, b-r/17, a+r/17, b+r/17, r, "#ffffff")
	}
	label("Meshport", r*4/3, r/12, w/2, c[2], 0)
	state := c[7]
	if p.online {
		state = c[9]
	}
	label("● "+p.lines[0], w/2, r/12, w-r/2, state, 2)
	for j := 1; j <= 4; j++ {
		top := j*r + r/3
		fg := c[2]
		if j == 4 {
			fg = c[10]
		}
		if j == 1 || j == 4 {
			paint(r/3, top-1, w-r/3, top, 0, c[8])
		}
		if j == p.hover {
			paint(r/4, top+2, w-r/4, top+r-2, r/2, c[5])
		}
		label(p.lines[j], r*4/3, top, w-r/3, fg, 0)
		x, y := r*5/6, top+r/2
		d := r / 5
		switch j {
		case 1:
			lines(fg, x-d, y-d*3/4, x+d, y-d*3/4, x+d, y+d/2, x-d, y+d/2, x-d, y-d*3/4)
			lines(fg, x, y+d/2, x, y+d)
			lines(fg, x-d/2, y+d, x+d/2, y+d)
		case 2:
			paint(x-d*3/4, y-d*3/4, x+d*3/4, y+d*3/4, r, fg)
			inner := c[1]
			if j == p.hover {
				inner = c[5]
			}
			paint(x-d/2, y-d/2, x+d/2, y+d/2, r, inner)
			for _, v := range [][2]int{{0, 10}, {0, -10}, {10, 0}, {-10, 0}, {7, 7}, {-7, 7}, {7, -7}, {-7, -7}} {
				lines(fg, x+d*v[0]/15, y+d*v[1]/15, x+d*v[0]/10, y+d*v[1]/10)
			}
		case 3:
			lines(fg, x-d, y, x+d, y)
		case 4:
			lines(fg, x, y-d, x, y)
			lines(fg, x-d/2, y-d*3/4, x-d, y-d/4, x-d, y+d/3, x-d/2, y+d*4/5, x, y+d, x+d/2, y+d*4/5, x+d, y+d/3, x+d, y-d/4, x+d/2, y-d*3/4)
		}
	}
	gdi.NewProc("BitBlt").Call(dc, 0, 0, uintptr(w), uintptr(height), buf, 0, 0, 0x00CC0020)
	user32.NewProc("ValidateRect").Call(p.hwnd, 0)
}
func popupProc(hwnd, msg, w, l uintptr) uintptr {
	p := &popup
	switch msg {
	case 0x84: // WM_NCHITTEST: STATIC defaults to HTTRANSPARENT without SS_NOTIFY.
		return 1 // HTCLIENT
	case 0x201: // WM_LBUTTONDOWN
		p.pressed = p.hit(l)
		if p.pressed != 0 {
			user32.NewProc("SetCapture").Call(hwnd)
		}
		return 0
	case 0x215: // WM_CAPTURECHANGED
		p.pressed = 0
		return 0
	case 15: // WM_PAINT
		p.draw()
		return 0
	case 20:
		return 1
	case 8, 16: // WM_KILLFOCUS / WM_CLOSE
		user32.NewProc("DestroyWindow").Call(hwnd)
		return 0
	case 2:
		gdi.NewProc("DeleteObject").Call(p.font)
		p.hwnd = 0
	case 0x200, 0x202, 0x100:
		n := p.hit(l)
		if msg == 0x202 {
			pressed := p.pressed
			if pressed == 0 {
				return 0
			}
			user32.NewProc("ReleaseCapture").Call()
			if n != pressed {
				return 0
			}
		}
		if msg == 0x100 {
			switch w {
			case 27:
				n = 0
			case 13:
				n = max(1, p.hover)
			case 38:
				if p.hover <= 1 {
					p.hover = 4
				} else {
					p.hover--
				}
				p.draw()
				return 0
			case 40:
				p.hover = p.hover%4 + 1
				p.draw()
				return 0
			default:
				return 0
			}
		}
		if msg == 0x200 {
			if n != p.hover {
				p.hover = n
				p.draw()
			}
			return 0
		}
		user32.NewProc("DestroyWindow").Call(hwnd)
		if n > 0 && n <= len(p.actions) {
			go p.actions[n-1]()
		}
		return 0
	}
	ret, _, _ := user32.NewProc("CallWindowProcW").Call(p.prev, hwnd, msg, w, l)
	return ret
}

func setupTrayPopup(a *agent.Agent, actions []func()) {
	cb := windows.NewCallback(popupProc)
	systray.SetOnSecondaryTapped(func() { showTrayPopup(a, actions, cb) })
}

// Explorer's overflow island may be above other topmost windows. Never
// position clickable rows beneath it, including on negative-coordinate displays.
func placePopup(x, y, width, height, gap int, work, overflow trayRect) (int, int) {
	left, top, right, bottom := int(work.Left), int(work.Top), int(work.Right), int(work.Bottom)
	x = max(left, min(x, right-width))
	y = max(top, min(y, bottom-height))
	l, t, r, b := int(overflow.Left), int(overflow.Top), int(overflow.Right), int(overflow.Bottom)
	if r <= l || b <= t || x >= r || x+width <= l || y >= b || y+height <= t {
		return x, y
	}
	switch {
	case t-gap-height >= top:
		y = t - gap - height
	case b+gap+height <= bottom:
		y = b + gap
	case l-gap-width >= left:
		x = l - gap - width
	case r+gap+width <= right:
		x = r + gap
	}
	return x, y
}

func overflowRect() trayRect {
	for _, s := range []string{"TopLevelWindowForOverflowXamlIsland", "NotifyIconOverflowWindow"} {
		cls, _ := windows.UTF16PtrFromString(s)
		h, _, _ := user32.NewProc("FindWindowW").Call(uintptr(unsafe.Pointer(cls)), 0)
		if h != 0 && windows.IsWindowVisible(windows.HWND(h)) {
			var r trayRect
			if ok, _, _ := user32.NewProc("GetWindowRect").Call(h, uintptr(unsafe.Pointer(&r))); ok != 0 {
				return r
			}
		}
	}
	return trayRect{}
}

func showTrayPopup(a *agent.Agent, actions []func(), cb uintptr) {
	if popup.hwnd != 0 {
		user32.NewProc("DestroyWindow").Call(popup.hwnd)
	}
	lang := a.TrayLanguage()
	t, v := trayLabels(lang), a.TrayAppearance()
	if len(v.Colors) != 14 {
		v.Colors = []string{"", "#ffffff", "#142943", "", "#edf6ff", "#e2edff", "", "#526681", "#d5e2f0", "#087d65", "#b4233c", "", "", ""}
	}
	face := map[string]string{"zh-CN": "Microsoft YaHei UI", "zh-TW": "Microsoft JhengHei UI"}[lang]
	if face == "" {
		face = "Segoe UI"
	}
	if v.Font == "deng" {
		face = "DengXian"
	}
	var pt struct{ X, Y int32 }
	user32.NewProc("GetCursorPos").Call(uintptr(unsafe.Pointer(&pt)))
	class, _ := windows.UTF16PtrFromString("STATIC")
	hwnd, _, _ := user32.NewProc("CreateWindowExW").Call(0x88, uintptr(unsafe.Pointer(class)), 0, 0x80000100, uintptr(pt.X), uintptr(pt.Y), 1, 1, 0, 0, 0, 0)
	if hwnd == 0 {
		return
	}
	dpi := uintptr(96)
	if f := user32.NewProc("GetDpiForWindow"); f.Find() == nil {
		if d, _, _ := f.Call(hwnd); d > 0 {
			dpi = d
		}
	}
	scale := int(dpi) * 100 / 96
	if v.Large {
		scale = scale * 13 / 10
	}
	row, width := 48*scale/100, 306*scale/100
	name, _ := windows.UTF16PtrFromString(face)
	font, _, _ := gdi.NewProc("CreateFontW").Call(uintptr(-15*scale/100), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(name)))
	popup = popupState{hwnd: hwnd, font: font, actions: actions, width: width, row: row, online: a.Status() == "online", colors: v.Colors, lines: []string{t.labels[a.Status()], t.open, t.settings, t.hide, t.quit}}
	popup.prev, _, _ = user32.NewProc("SetWindowLongPtrW").Call(hwnd, ^uintptr(3), cb)
	if popup.prev == 0 {
		user32.NewProc("DestroyWindow").Call(hwnd)
		gdi.NewProc("DeleteObject").Call(font)
		return
	}
	height := 5*row + 2*(row/3)
	region, _, _ := gdi.NewProc("CreateRoundRectRgn").Call(0, 0, uintptr(width+1), uintptr(height+1), uintptr(row*4/5), uintptr(row*4/5))
	if region != 0 {
		if ok, _, _ := user32.NewProc("SetWindowRgn").Call(hwnd, region, 1); ok == 0 {
			gdi.NewProc("DeleteObject").Call(region)
		}
	}
	x, y := int(pt.X)-width, int(pt.Y)-height
	mon, _, _ := user32.NewProc("MonitorFromWindow").Call(hwnd, 2)
	var info struct {
		Size          uint32
		Monitor, Work trayRect
		Flags         uint32
	}
	info.Size = uint32(unsafe.Sizeof(info))
	if ok, _, _ := user32.NewProc("GetMonitorInfoW").Call(mon, uintptr(unsafe.Pointer(&info))); ok != 0 {
		x, y = placePopup(x, y, width, height, max(6, row/6), info.Work, overflowRect())
	}
	user32.NewProc("SetWindowPos").Call(hwnd, ^uintptr(0), uintptr(x), uintptr(y), uintptr(width), uintptr(height), 0x40)
	user32.NewProc("SetForegroundWindow").Call(hwnd)
	user32.NewProc("SetFocus").Call(hwnd)
}
