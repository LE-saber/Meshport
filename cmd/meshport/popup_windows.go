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
	hwnd, prev, font  uintptr
	row, width, hover int
	lines             []string
	actions           []func()
	colors            []string
}

var popup popupState

func colorRef(hex string) uintptr {
	c, _ := strconv.ParseUint(hex[1:], 16, 32)
	return uintptr((c&255)<<16 | c&0xff00 | c>>16)
}
func (p *popupState) draw() {
	dc, _, _ := user32.NewProc("GetDC").Call(p.hwnd)
	if dc == 0 {
		return
	}
	defer user32.NewProc("ReleaseDC").Call(p.hwnd, dc)
	old, _, _ := gdi.NewProc("SelectObject").Call(dc, p.font)
	defer gdi.NewProc("SelectObject").Call(dc, old)
	gdi.NewProc("SetBkMode").Call(dc, 1)
	for j, line := range p.lines {
		bg, fg := 1, 2
		if j == 0 {
			fg = 7
		} else if j == 4 {
			fg = 10
		}
		if j == p.hover {
			bg = 5
		}
		r := trayRect{0, int32(p.row * j), int32(p.width), int32(p.row * (j + 1))}
		brush, _, _ := gdi.NewProc("CreateSolidBrush").Call(colorRef(p.colors[bg]))
		user32.NewProc("FillRect").Call(dc, uintptr(unsafe.Pointer(&r)), brush)
		gdi.NewProc("DeleteObject").Call(brush)
		gdi.NewProc("SetTextColor").Call(dc, colorRef(p.colors[fg]))
		r.Left = int32(p.row / 3)
		r.Right -= r.Left
		str, _ := windows.UTF16PtrFromString(line)
		user32.NewProc("DrawTextW").Call(dc, uintptr(unsafe.Pointer(str)), ^uintptr(0), uintptr(unsafe.Pointer(&r)), 0x8024)
	}
	user32.NewProc("ValidateRect").Call(p.hwnd, 0)
}
func popupProc(hwnd, msg, w, l uintptr) uintptr {
	p := &popup
	switch msg {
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
		n := int(int16(l>>16)) / p.row
		if msg == 0x100 {
			switch w {
			case 27:
				n = 0
			case 13:
				n = p.hover
			case 38:
				p.hover = (p.hover+2)%4 + 1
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

func showTrayPopup(a *agent.Agent, actions []func(), cb uintptr) {
	if popup.hwnd != 0 {
		user32.NewProc("DestroyWindow").Call(popup.hwnd)
	}
	lang := a.TrayLanguage()
	t, v := trayLabels(lang), a.TrayAppearance()
	if len(v.Colors) != 14 {
		v.Colors = []string{"", "#f7fbff", "#142943", "", "", "#e2edff", "", "#526681", "", "", "#b4233c", "", "", ""}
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
	hwnd, _, _ := user32.NewProc("CreateWindowExW").Call(0x88, uintptr(unsafe.Pointer(class)), 0, 0x80000000, uintptr(pt.X), uintptr(pt.Y), 1, 1, 0, 0, 0, 0)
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
	row, width := 46*scale/100, 278*scale/100
	name, _ := windows.UTF16PtrFromString(face)
	font, _, _ := gdi.NewProc("CreateFontW").Call(uintptr(-15*scale/100), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(name)))
	popup = popupState{hwnd: hwnd, font: font, actions: actions, width: width, row: row, hover: 1, colors: v.Colors, lines: []string{"Meshport · " + t.labels[a.Status()], t.open, t.settings, t.hide, t.quit}}
	popup.prev, _, _ = user32.NewProc("SetWindowLongPtrW").Call(hwnd, ^uintptr(3), cb)
	if popup.prev == 0 {
		user32.NewProc("DestroyWindow").Call(hwnd)
		gdi.NewProc("DeleteObject").Call(font)
		return
	}
	x, y := int(pt.X)-width, int(pt.Y)-5*row
	mon, _, _ := user32.NewProc("MonitorFromWindow").Call(hwnd, 2)
	var info struct {
		Size          uint32
		Monitor, Work trayRect
		Flags         uint32
	}
	info.Size = uint32(unsafe.Sizeof(info))
	if ok, _, _ := user32.NewProc("GetMonitorInfoW").Call(mon, uintptr(unsafe.Pointer(&info))); ok != 0 {
		x = max(int(info.Work.Left), min(x, int(info.Work.Right)-width))
		y = max(int(info.Work.Top), min(y, int(info.Work.Bottom)-5*row))
	}
	user32.NewProc("SetWindowPos").Call(hwnd, ^uintptr(0), uintptr(x), uintptr(y), uintptr(width), uintptr(5*row), 0x40)
	user32.NewProc("SetForegroundWindow").Call(hwnd)
	user32.NewProc("SetFocus").Call(hwnd)
}
