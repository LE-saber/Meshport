package main

import (
	"math"
	"strconv"
	"strings"
	"sync"
	"unsafe"

	"fyne.io/systray"
	"golang.org/x/sys/windows"
	"meshport/internal/agent"
)

var (
	appProcesses          sync.Map
	user32                = windows.NewLazySystemDLL("user32.dll")
	gdi                   = windows.NewLazySystemDLL("gdi32.dll")
	postMessage           = user32.NewProc("PostMessageW")
	procGetTextExtentPt32 = gdi.NewProc("GetTextExtentPoint32W")
	procGdiFlush          = gdi.NewProc("GdiFlush")
	procCreateDIBSection  = gdi.NewProc("CreateDIBSection")
	procAttachThreadInput = user32.NewProc("AttachThreadInput")
	procGetForegroundWnd  = user32.NewProc("GetForegroundWindow")
	procBringWindowToTop  = user32.NewProc("BringWindowToTop")
	procGetCurrentTID     = windows.NewLazySystemDLL("kernel32.dll").NewProc("GetCurrentThreadId")
	procCopyRect          = user32.NewProc("CopyRect")
	closeCallback         = windows.NewCallback(func(hwnd windows.HWND, _ uintptr) uintptr {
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

type bitmapInfoHeader struct {
	Size          uint32
	Width         int32
	Height        int32
	Planes        uint16
	BitCount      uint16
	Compression   uint32
	SizeImage     uint32
	XPelsPerMeter int32
	YPelsPerMeter int32
	ClrUsed       uint32
	ClrImportant  uint32
}

type bitmapInfo struct {
	Header bitmapInfoHeader
	Colors [1]uint32
}

type popupState struct {
	hwnd, prev, font           uintptr
	memDC, dib, oldBmp         uintptr
	bits                       unsafe.Pointer
	bufW, bufH                 int
	row, width, hover, pressed int
	dpi                        uintptr
	large                      bool
	face                       string
	online                     bool
	lines                      []string
	actions                    []func()
	colors                     []string
}

var popup popupState

type rgb struct{ r, g, b uint8 }

func parseRGB(hex string) (rgb, bool) {
	s := strings.TrimPrefix(hex, "#")
	if len(s) != 6 {
		return rgb{}, false
	}
	v, err := strconv.ParseUint(s, 16, 32)
	if err != nil {
		return rgb{}, false
	}
	return rgb{uint8(v >> 16), uint8(v >> 8), uint8(v)}, true
}

func colorRef(hex string) uintptr {
	c, ok := parseRGB(hex)
	if !ok {
		return 0
	}
	return uintptr(c.b)<<16 | uintptr(c.g)<<8 | uintptr(c.r)
}

func (c rgb) pixel() uint32 {
	return uint32(c.r)<<16 | uint32(c.g)<<8 | uint32(c.b)
}

func lerpRGB(a, b rgb, t float64) rgb {
	if t <= 0 {
		return a
	}
	if t >= 1 {
		return b
	}
	return rgb{
		r: uint8(float64(a.r)*(1-t) + float64(b.r)*t + 0.5),
		g: uint8(float64(a.g)*(1-t) + float64(b.g)*t + 0.5),
		b: uint8(float64(a.b)*(1-t) + float64(b.b)*t + 0.5),
	}
}

func blendPixel(dst, src rgb, alpha float64) rgb {
	if alpha <= 0 {
		return dst
	}
	if alpha >= 1 {
		return src
	}
	return lerpRGB(dst, src, alpha)
}

func srgbChannel(v uint8) float64 {
	c := float64(v) / 255.0
	if c <= 0.03928 {
		return c / 12.92
	}
	return math.Pow((c+0.055)/1.055, 2.4)
}

func relativeLuminance(hex string) (float64, bool) {
	c, ok := parseRGB(hex)
	if !ok {
		return 0, false
	}
	return 0.2126*srgbChannel(c.r) + 0.7152*srgbChannel(c.g) + 0.0722*srgbChannel(c.b), true
}

// contrastRatio computes the WCAG 2.1 contrast ratio between two hex colors.
func contrastRatio(fg, bg string) float64 {
	l1, ok1 := relativeLuminance(fg)
	l2, ok2 := relativeLuminance(bg)
	if !ok1 || !ok2 {
		return 0
	}
	if l1 < l2 {
		l1, l2 = l2, l1
	}
	return (l1 + 0.05) / (l2 + 0.05)
}

// ensureContrast guarantees readable foreground text (>= 3.5:1) against both
// surface and panel backgrounds, falling back to dark-on-light or light-on-dark.
func ensureContrast(fg, bg1, bg2 string) string {
	const minRatio = 3.5
	if contrastRatio(fg, bg1) >= minRatio && contrastRatio(fg, bg2) >= minRatio {
		return fg
	}
	const darkInk = "#142943"
	const lightInk = "#f2f5fa"
	darkMin := min(contrastRatio(darkInk, bg1), contrastRatio(darkInk, bg2))
	lightMin := min(contrastRatio(lightInk, bg1), contrastRatio(lightInk, bg2))
	if lightMin > darkMin {
		return lightInk
	}
	return darkInk
}

// headerSplit allocates horizontal space between the app title and status text.
// Status gets at least 60% of the header when tight so labels like
// "● Awaiting approval" and large-font mode remain readable.
func headerSplit(headerLeft, headerRight, titleW, statusW, gap int) (titleRight, statusLeft int) {
	headerW := headerRight - headerLeft
	if headerW <= 0 {
		return headerLeft, headerLeft
	}
	if titleW+gap+statusW <= headerW {
		return headerLeft + titleW, headerLeft + titleW + gap
	}
	maxTitleW := headerW * 40 / 100
	tr := headerLeft + min(titleW, maxTitleW)
	return tr, min(headerRight, tr+gap)
}

func measureTextWidth(dc uintptr, s string) int {
	u16, err := windows.UTF16FromString(s)
	if err != nil || len(u16) <= 1 {
		return 0
	}
	var sz struct{ cx, cy int32 }
	procGetTextExtentPt32.Call(dc, uintptr(unsafe.Pointer(&u16[0])), uintptr(len(u16)-1), uintptr(unsafe.Pointer(&sz)))
	return int(sz.cx)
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

func (p *popupState) releaseBuffer() {
	if p.memDC != 0 {
		if p.oldBmp != 0 {
			gdi.NewProc("SelectObject").Call(p.memDC, p.oldBmp)
			p.oldBmp = 0
		}
		if p.dib != 0 {
			gdi.NewProc("DeleteObject").Call(p.dib)
			p.dib = 0
		}
		gdi.NewProc("DeleteDC").Call(p.memDC)
		p.memDC = 0
	}
	p.bits = nil
	p.bufW, p.bufH = 0, 0
}

func (p *popupState) ensureBuffer(dc uintptr, w, h int) bool {
	if p.memDC != 0 && p.dib != 0 && p.bits != nil && p.bufW == w && p.bufH == h {
		return true
	}
	p.releaseBuffer()
	memDC, _, _ := gdi.NewProc("CreateCompatibleDC").Call(dc)
	if memDC == 0 {
		return false
	}
	var bi bitmapInfo
	bi.Header = bitmapInfoHeader{
		Size:        uint32(unsafe.Sizeof(bi.Header)),
		Width:       int32(w),
		Height:      -int32(h), // top-down DIB
		Planes:      1,
		BitCount:    32,
		Compression: 0, // BI_RGB
	}
	var bits unsafe.Pointer
	dib, _, _ := procCreateDIBSection.Call(dc, uintptr(unsafe.Pointer(&bi)), 0, uintptr(unsafe.Pointer(&bits)), 0, 0)
	if dib == 0 || bits == nil {
		if dib != 0 {
			gdi.NewProc("DeleteObject").Call(dib)
		}
		gdi.NewProc("DeleteDC").Call(memDC)
		return false
	}
	oldBmp, _, _ := gdi.NewProc("SelectObject").Call(memDC, dib)
	p.memDC, p.dib, p.oldBmp, p.bits = memDC, dib, oldBmp, bits
	p.bufW, p.bufH = w, h
	return true
}

func sdfRoundRect(px, py, left, top, right, bottom, rad float64) float64 {
	cx, cy := (left+right)*0.5, (top+bottom)*0.5
	hw, hh := (right-left)*0.5-rad, (bottom-top)*0.5-rad
	if hw < 0 {
		hw = 0
	}
	if hh < 0 {
		hh = 0
	}
	dx := math.Abs(px-cx) - hw
	dy := math.Abs(py-cy) - hh
	qx, qy := math.Max(dx, 0), math.Max(dy, 0)
	return math.Hypot(qx, qy) + math.Min(math.Max(dx, dy), 0) - rad
}

func sdfSeg(px, py, ax, ay, bx, by float64) float64 {
	dx, dy := bx-ax, by-ay
	denom := dx*dx + dy*dy
	if denom == 0 {
		return math.Hypot(px-ax, py-ay)
	}
	t := ((px-ax)*dx + (py-ay)*dy) / denom
	if t < 0 {
		t = 0
	} else if t > 1 {
		t = 1
	}
	return math.Hypot(px-(ax+t*dx), py-(ay+t*dy))
}

func coverage(dist float64) float64 {
	return math.Max(0, math.Min(1, 0.5-dist))
}

// paintSupersampled renders a 2x2 supersampled icon or badge callback into pixels.
func paintSupersampled(pixels []uint32, bufW, bufH, x0, y0, x1, y1 int, sample func(px, py float64) (rgb, float64)) {
	if x0 < 0 {
		x0 = 0
	}
	if y0 < 0 {
		y0 = 0
	}
	if x1 > bufW {
		x1 = bufW
	}
	if y1 > bufH {
		y1 = bufH
	}
	offsets := [4][2]float64{{0.25, 0.25}, {0.75, 0.25}, {0.25, 0.75}, {0.75, 0.75}}
	for y := y0; y < y1; y++ {
		row := pixels[y*bufW:]
		for x := x0; x < x1; x++ {
			var sr, sg, sb, sa float64
			for _, o := range offsets {
				c, a := sample(float64(x)+o[0], float64(y)+o[1])
				if a > 0 {
					sr += float64(c.r) * a
					sg += float64(c.g) * a
					sb += float64(c.b) * a
					sa += a
				}
			}
			if sa <= 0 {
				continue
			}
			alpha := sa * 0.25
			src := rgb{
				r: uint8(math.Round(sr / sa)),
				g: uint8(math.Round(sg / sa)),
				b: uint8(math.Round(sb / sa)),
			}
			d := row[x]
			dst := rgb{uint8(d >> 16), uint8(d >> 8), uint8(d)}
			row[x] = blendPixel(dst, src, alpha).pixel()
		}
	}
}

func (p *popupState) draw() {
	dc, _, _ := user32.NewProc("GetDC").Call(p.hwnd)
	if dc == 0 {
		return
	}
	defer user32.NewProc("ReleaseDC").Call(p.hwnd, dc)
	w, r := p.width, p.row
	height := 5*r + 2*(r/3)
	if w <= 0 || height <= 0 || !p.ensureBuffer(dc, w, height) {
		return
	}
	buf := p.memDC
	pixels := unsafe.Slice((*uint32)(p.bits), w*height)

	c := p.colors
	surface, _ := parseRGB(c[1])
	panel, _ := parseRGB(c[4])
	hoverBG, _ := parseRGB(c[5])
	border, _ := parseRGB(c[8])

	inkHex := ensureContrast(c[2], c[1], c[4])
	stateHex := c[7]
	if p.online {
		stateHex = c[9]
	}
	stateHex = ensureContrast(stateHex, c[1], c[4])
	quitHex := ensureContrast(c[10], c[1], c[4])
	inkRGB, _ := parseRGB(inkHex)
	quitRGB, _ := parseRGB(quitHex)

	// Smooth anti-aliased rounded popup background with surface-to-panel gradient.
	outerRad := float64(r) * 0.4
	gradTop := float64(r) * 0.45
	gradBot := float64(height) - float64(r)*0.45
	gradSpan := math.Max(1, gradBot-gradTop)
	for y := 0; y < height; y++ {
		py := float64(y) + 0.5
		t := (py - gradTop) / gradSpan
		if t < 0 {
			t = 0
		} else if t > 1 {
			t = 1
		}
		fill := lerpRGB(surface, panel, t)
		row := pixels[y*w:]
		for x := 0; x < w; x++ {
			px := float64(x) + 0.5
			innerDist := sdfRoundRect(px, py, 1, 1, float64(w-1), float64(height-1), math.Max(1, outerRad-1))
			row[x] = blendPixel(border, fill, coverage(innerDist)).pixel()
		}
	}

	// Separator lines and active hover pill.
	sepLeft, sepRight := r/3, w-r/3
	for _, j := range []int{1, 4} {
		sy := j*r + r/3 - 1
		if sy >= 0 && sy < height {
			row := pixels[sy*w:]
			for x := sepLeft; x < sepRight && x < w; x++ {
				row[x] = border.pixel()
			}
		}
	}
	if p.hover >= 1 && p.hover <= 4 {
		top := p.hover*r + r/3
		hLeft, hRight := float64(r)/4, float64(w)-float64(r)/4
		hTop, hBot := float64(top)+2, float64(top+r)-2
		hRad := float64(r) * 0.25
		y0, y1 := max(0, int(hTop)-1), min(height, int(hBot)+2)
		x0, x1 := max(0, int(hLeft)-1), min(w, int(hRight)+2)
		for y := y0; y < y1; y++ {
			py := float64(y) + 0.5
			row := pixels[y*w:]
			for x := x0; x < x1; x++ {
				px := float64(x) + 0.5
				a := coverage(sdfRoundRect(px, py, hLeft, hTop, hRight, hBot, hRad))
				if a > 0 {
					d := row[x]
					dst := rgb{uint8(d >> 16), uint8(d >> 8), uint8(d)}
					row[x] = blendPixel(dst, hoverBG, a).pixel()
				}
			}
		}
	}

	// 2x2 supersampled flat Hex Gate brand logo mark (matches tray icon exactly).
	palKey := "offline"
	if p.online {
		palKey = "online"
	}
	pal := hexPaletteFor(palKey)
	bx, by := float64(r)*0.5, float64(r)*0.25
	bSize := float64(r) * 2.0 / 3.0
	bScale := bSize / 64.0
	bAA := 0.65 / bScale
	paintSupersampled(pixels, w, height, int(bx)-2, int(by)-2, int(bx+bSize)+3, int(by+bSize)+3, func(px, py float64) (rgb, float64) {
		mx := (px - bx) / bScale
		my := (py - by) / bScale
		rr, gg, bb, aBg := sampleHexGate(mx, my, bAA, pal)
		if aBg <= 0 {
			return rgb{}, 0
		}
		return rgb{
			r: uint8(math.Round(math.Max(0, math.Min(255, rr)))),
			g: uint8(math.Round(math.Max(0, math.Min(255, gg)))),
			b: uint8(math.Round(math.Max(0, math.Min(255, bb)))),
		}, aBg
	})

	// 2x2 supersampled menu icons.
	stroke := math.Max(0.9, float64(r)/34.0)
	iconD := float64(r) / 5.0
	iconX := float64(r) * 5.0 / 6.0
	for j := 1; j <= 4; j++ {
		top := j*r + r/3
		iconY := float64(top) + float64(r)*0.5
		fg := inkRGB
		if j == 4 {
			fg = quitRGB
		}
		pad := int(iconD) + 4
		x0, y0, x1, y1 := int(iconX)-pad, int(iconY)-pad, int(iconX)+pad+1, int(iconY)+pad+1
		paintSupersampled(pixels, w, height, x0, y0, x1, y1, func(px, py float64) (rgb, float64) {
			var dist float64
			switch j {
			case 1: // Open window / monitor
				frame := math.Abs(sdfRoundRect(px, py, iconX-iconD, iconY-iconD*0.75, iconX+iconD, iconY+iconD*0.42, iconD*0.18)) - stroke*0.85
				stem := sdfSeg(px, py, iconX, iconY+iconD*0.42, iconX, iconY+iconD*0.88) - stroke*0.85
				base := sdfSeg(px, py, iconX-iconD*0.52, iconY+iconD*0.88, iconX+iconD*0.52, iconY+iconD*0.88) - stroke*0.85
				dist = math.Min(frame, math.Min(stem, base))
			case 2: // Settings gear (hollow ring + 8 crisp teeth)
				rad := math.Hypot(px-iconX, py-iconY)
				ring := math.Abs(rad-iconD*0.58) - iconD*0.18
				teeth := 1e9
				for k := 0; k < 8; k++ {
					ang := float64(k) * math.Pi / 4.0
					ca, sa := math.Cos(ang), math.Sin(ang)
					td := sdfSeg(px, py, iconX+ca*iconD*0.62, iconY+sa*iconD*0.62, iconX+ca*iconD*0.92, iconY+sa*iconD*0.92) - iconD*0.16
					if td < teeth {
						teeth = td
					}
				}
				dist = math.Min(ring, teeth)
				// Punch clean inner hole so underlying gradient/hover shows through.
				if rad < iconD*0.38 {
					dist = math.Max(dist, iconD*0.38-rad)
				}
			case 3: // Hide / minimize
				dist = sdfSeg(px, py, iconX-iconD*0.85, iconY, iconX+iconD*0.85, iconY) - stroke
			case 4: // Quit / power button
				rad := math.Hypot(px-iconX, py-iconY+iconD*0.04)
				arc := math.Abs(rad-iconD*0.76) - stroke*0.9
				dx := px - iconX
				dy := py - (iconY + iconD*0.04)
				// Open top gap (~72 deg) centered straight up (-90 deg).
				if dy < 0 && math.Abs(dx) < -dy*0.72 {
					ang := 0.624 // atan(0.72)
					lx := iconX - math.Sin(ang)*iconD*0.76
					ly := iconY + iconD*0.04 - math.Cos(ang)*iconD*0.76
					rx := iconX + math.Sin(ang)*iconD*0.76
					arc = math.Min(math.Hypot(px-lx, py-ly), math.Hypot(px-rx, py-ly)) - stroke*0.9
				}
				stem := sdfSeg(px, py, iconX, iconY-iconD*0.95, iconX, iconY-iconD*0.08) - stroke*0.9
				dist = math.Min(arc, stem)
			}
			return fg, coverage(dist)
		})
	}

	procGdiFlush.Call()

	oldFont, _, _ := gdi.NewProc("SelectObject").Call(buf, p.font)
	defer gdi.NewProc("SelectObject").Call(buf, oldFont)
	gdi.NewProc("SetBkMode").Call(buf, 1) // TRANSPARENT

	label := func(s string, x, y, right int, color string, flags uintptr) {
		if right <= x {
			return
		}
		box := trayRect{int32(x), int32(y), int32(right), int32(y + r)}
		str, _ := windows.UTF16PtrFromString(s)
		gdi.NewProc("SetTextColor").Call(buf, colorRef(color))
		user32.NewProc("DrawTextW").Call(buf, uintptr(unsafe.Pointer(str)), ^uintptr(0), uintptr(unsafe.Pointer(&box)), 0x8824|flags)
	}

	statusStr := "● " + p.lines[0]
	headerLeft, headerRight := r*4/3, w-r/2
	titleW := measureTextWidth(buf, "Meshport")
	statusW := measureTextWidth(buf, statusStr)
	titleRight, statusLeft := headerSplit(headerLeft, headerRight, titleW, statusW, max(6, r/5))
	label("Meshport", headerLeft, r/12, titleRight, inkHex, 0)
	label(statusStr, statusLeft, r/12, headerRight, stateHex, 2)

	for j := 1; j <= 4; j++ {
		top := j*r + r/3
		fg := inkHex
		if j == 4 {
			fg = quitHex
		}
		label(p.lines[j], r*4/3, top, w-r/3, fg, 0)
	}

	gdi.NewProc("BitBlt").Call(dc, 0, 0, uintptr(w), uintptr(height), buf, 0, 0, 0x00CC0020)
	user32.NewProc("ValidateRect").Call(p.hwnd, 0)
}

func (p *popupState) applyDPI(dpi uintptr, suggested *trayRect) {
	if dpi == 0 {
		dpi = 96
	}
	scale := int(dpi) * 100 / 96
	if p.large {
		scale = scale * 13 / 10
	}
	p.dpi = dpi
	p.row, p.width = 48*scale/100, 306*scale/100
	if p.font != 0 {
		gdi.NewProc("DeleteObject").Call(p.font)
	}
	name, _ := windows.UTF16PtrFromString(p.face)
	p.font, _, _ = gdi.NewProc("CreateFontW").Call(uintptr(-15*scale/100), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(name)))
	height := 5*p.row + 2*(p.row/3)
	region, _, _ := gdi.NewProc("CreateRoundRectRgn").Call(0, 0, uintptr(p.width+1), uintptr(height+1), uintptr(p.row*4/5), uintptr(p.row*4/5))
	if region != 0 {
		if ok, _, _ := user32.NewProc("SetWindowRgn").Call(p.hwnd, region, 1); ok == 0 {
			gdi.NewProc("DeleteObject").Call(region)
		}
	}
	x, y := int(suggested.Left), int(suggested.Top)
	user32.NewProc("SetWindowPos").Call(p.hwnd, ^uintptr(0), uintptr(x), uintptr(y), uintptr(p.width), uintptr(height), 0x10|0x04) // SWP_NOACTIVATE|SWP_NOZORDER
	p.draw()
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
	case 20: // WM_ERASEBKGND
		return 1
	case 6: // WM_ACTIVATE
		if w&0xffff == 0 { // WA_INACTIVE
			user32.NewProc("DestroyWindow").Call(hwnd)
		}
		return 0
	case 0x02E0: // WM_DPICHANGED
		if p.hwnd != 0 && l != 0 {
			var suggested trayRect
			if ok, _, _ := procCopyRect.Call(uintptr(unsafe.Pointer(&suggested)), l); ok != 0 {
				p.applyDPI(w&0xffff, &suggested)
			}
		}
		return 0
	case 8, 16: // WM_KILLFOCUS / WM_CLOSE
		user32.NewProc("DestroyWindow").Call(hwnd)
		return 0
	case 2: // WM_DESTROY
		p.releaseBuffer()
		if p.font != 0 {
			gdi.NewProc("DeleteObject").Call(p.font)
			p.font = 0
		}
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
			case 27: // VK_ESCAPE
				n = 0
			case 13: // VK_RETURN
				n = max(1, p.hover)
			case 38: // VK_UP
				if p.hover <= 1 {
					p.hover = 4
				} else {
					p.hover--
				}
				p.draw()
				return 0
			case 40: // VK_DOWN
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

func forceForeground(hwnd uintptr) {
	if ok, _, _ := procSetForegroundWindow.Call(hwnd); ok != 0 {
		user32.NewProc("SetFocus").Call(hwnd)
		return
	}
	fg, _, _ := procGetForegroundWnd.Call()
	var fgTID, curTID uintptr
	if fg != 0 {
		var pid uint32
		tid, _ := windows.GetWindowThreadProcessId(windows.HWND(fg), &pid)
		fgTID = uintptr(tid)
		curTID, _, _ = procGetCurrentTID.Call()
		if fgTID != 0 && curTID != 0 && fgTID != curTID {
			procAttachThreadInput.Call(curTID, fgTID, 1)
			defer procAttachThreadInput.Call(curTID, fgTID, 0)
		}
	}
	procBringWindowToTop.Call(hwnd)
	procSetForegroundWindow.Call(hwnd)
	user32.NewProc("SetFocus").Call(hwnd)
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
	popup = popupState{
		hwnd:    hwnd,
		font:    font,
		actions: actions,
		width:   width,
		row:     row,
		dpi:     dpi,
		large:   v.Large,
		face:    face,
		online:  a.Status() == "online",
		colors:  v.Colors,
		lines:   []string{t.labels[a.Status()], t.open, t.settings, t.hide, t.quit},
	}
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
	forceForeground(hwnd)
}
