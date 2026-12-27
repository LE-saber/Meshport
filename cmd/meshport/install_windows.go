package main

import (
	"encoding/binary"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	ole32              = windows.NewLazySystemDLL("ole32.dll")
	procCoInitializeEx = ole32.NewProc("CoInitializeEx")
	procCoUninitialize = ole32.NewProc("CoUninitialize")
	procCoCreateInst   = ole32.NewProc("CoCreateInstance")

	clsidShellLink     = windows.GUID{Data1: 0x00021401, Data2: 0x0000, Data3: 0x0000, Data4: [8]byte{0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}}
	iidIShellLinkW     = windows.GUID{Data1: 0x000214F9, Data2: 0x0000, Data3: 0x0000, Data4: [8]byte{0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}}
	iidIPersistFile    = windows.GUID{Data1: 0x0000010B, Data2: 0x0000, Data3: 0x0000, Data4: [8]byte{0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}}
	iidIPropertyStore  = windows.GUID{Data1: 0x886D8EEB, Data2: 0x8CF2, Data3: 0x4446, Data4: [8]byte{0x8D, 0x02, 0xCD, 0xBA, 0x1D, 0xBD, 0xCF, 0x99}}
	pkeyAppUserModelID = propertyKey{fmtid: windows.GUID{Data1: 0x9F4C2855, Data2: 0x9F79, Data3: 0x4B39, Data4: [8]byte{0xA8, 0xD0, 0xE1, 0xD4, 0x2D, 0xE1, 0xD5, 0xF3}}, pid: 5}
)

type propertyKey struct {
	fmtid windows.GUID
	pid   uint32
}

type propVariantStr struct {
	vt         uint16
	r1, r2, r3 uint16
	val        uintptr
	pad        uintptr
}

type comObj struct {
	vtbl *[32]uintptr
}

func comCall(obj *comObj, idx int, args ...uintptr) uintptr {
	all := make([]uintptr, 0, len(args)+1)
	all = append(all, uintptr(unsafe.Pointer(obj)))
	all = append(all, args...)
	r, _, _ := syscall.SyscallN(obj.vtbl[idx], all...)
	return r
}

func createShortcut(lnkPath, exePath, appID string) error {
	if lnkPath == "" || exePath == "" {
		return errors.New("empty shortcut path")
	}
	if err := os.MkdirAll(filepath.Dir(lnkPath), 0o755); err != nil {
		return err
	}
	hr, _, _ := procCoInitializeEx.Call(0, 0x2) // COINIT_APARTMENTTHREADED
	if hr == 0 || hr == 1 {
		defer procCoUninitialize.Call()
	} else if hr != 0x80010106 { // RPC_E_CHANGED_MODE is usable without uninit
		return fmt.Errorf("CoInitializeEx: 0x%x", hr)
	}
	var link *comObj
	hr, _, _ = procCoCreateInst.Call(
		uintptr(unsafe.Pointer(&clsidShellLink)),
		0,
		1, // CLSCTX_INPROC_SERVER
		uintptr(unsafe.Pointer(&iidIShellLinkW)),
		uintptr(unsafe.Pointer(&link)),
	)
	if int32(hr) < 0 || link == nil {
		return fmt.Errorf("CoCreateInstance(ShellLink): 0x%x", hr)
	}
	defer comCall(link, 2) // IUnknown::Release

	pExe, err := windows.UTF16PtrFromString(exePath)
	if err != nil {
		return err
	}
	pDir, err := windows.UTF16PtrFromString(filepath.Dir(exePath))
	if err != nil {
		return err
	}
	pDesc, _ := windows.UTF16PtrFromString("Meshport private mesh client")
	pLnk, err := windows.UTF16PtrFromString(lnkPath)
	if err != nil {
		return err
	}

	if hr = comCall(link, 20, uintptr(unsafe.Pointer(pExe))); int32(hr) < 0 { // SetPath
		return fmt.Errorf("SetPath: 0x%x", hr)
	}
	comCall(link, 9, uintptr(unsafe.Pointer(pDir)))     // SetWorkingDirectory
	comCall(link, 17, uintptr(unsafe.Pointer(pExe)), 0) // SetIconLocation(exe, 0)
	comCall(link, 7, uintptr(unsafe.Pointer(pDesc)))    // SetDescription

	if appID != "" {
		var store *comObj
		hr = comCall(link, 0, uintptr(unsafe.Pointer(&iidIPropertyStore)), uintptr(unsafe.Pointer(&store)))
		if int32(hr) >= 0 && store != nil {
			defer comCall(store, 2)
			if pID, e := windows.UTF16PtrFromString(appID); e == nil {
				pv := propVariantStr{vt: 31, val: uintptr(unsafe.Pointer(pID))} // VT_LPWSTR
				if hr = comCall(store, 6, uintptr(unsafe.Pointer(&pkeyAppUserModelID)), uintptr(unsafe.Pointer(&pv))); int32(hr) >= 0 {
					comCall(store, 7) // Commit
				}
			}
		}
	}

	var persist *comObj
	hr = comCall(link, 0, uintptr(unsafe.Pointer(&iidIPersistFile)), uintptr(unsafe.Pointer(&persist)))
	if int32(hr) < 0 || persist == nil {
		return fmt.Errorf("QueryInterface(IPersistFile): 0x%x", hr)
	}
	defer comCall(persist, 2)
	if hr = comCall(persist, 6, uintptr(unsafe.Pointer(pLnk)), 1); int32(hr) < 0 { // Save(path, TRUE)
		return fmt.Errorf("IPersistFile::Save: 0x%x", hr)
	}
	return nil
}

// createStartMenuShortcut registers Meshport's Start Menu shortcut with its
// AppUserModelID so Windows toast notifications display Meshport's identity.
func createStartMenuShortcut(exePath string) error {
	p := startMenuShortcutPath()
	if p == "" {
		return errors.New("missing APPDATA")
	}
	return createShortcut(p, exePath, appUserModelID)
}

// Identify the owner of the exact IPv4 loopback listener. Never close other tray apps.
func listenerPID(port uint16) (uint32, error) {
	f := windows.NewLazySystemDLL("iphlpapi.dll").NewProc("GetExtendedTcpTable")
	size := uint32(16384)
	for retry := 0; retry < 3; retry++ {
		buf := make([]byte, size)
		rc, _, _ := f.Call(uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&size)), 0, 2, 3, 0)
		if rc == 122 {
			continue
		}
		if rc != 0 {
			return 0, windows.Errno(rc)
		}
		count := binary.LittleEndian.Uint32(buf)
		for i := 0; i < int(count) && 4+(i+1)*24 <= len(buf); i++ {
			row := buf[4+i*24:]
			if binary.BigEndian.Uint32(row[4:]) == 0x7f000001 && binary.BigEndian.Uint16(row[8:]) == port {
				return binary.LittleEndian.Uint32(row[20:]), nil
			}
		}
		break
	}
	return 0, errors.New("no Meshport listener")
}
func stopInstalled(c common, port uint16) error {
	if portFree(c.listen) {
		return nil
	}
	if !running(c.listen) {
		return errors.New("Meshport port in use")
	}
	pid, err := listenerPID(port)
	if err != nil {
		return err
	}
	proc, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.SYNCHRONIZE, false, pid)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(proc)
	path := make([]uint16, 32768)
	n := uint32(len(path))
	if err = windows.QueryFullProcessImageName(proc, 0, &path[0], &n); err != nil {
		return err
	}
	if !strings.EqualFold(filepath.Base(windows.UTF16ToString(path)), "meshport.exe") {
		return errors.New("close the running portable client before upgrading")
	}
	tok, err := readToken(c.data)
	if err != nil {
		return err
	}
	if _, err = localState(c.listen, tok); err != nil {
		return errors.New("different client profile is running; close it first")
	}
	var tray windows.HWND
	cb := windows.NewCallback(func(hwnd windows.HWND, _ uintptr) uintptr {
		var owner uint32
		_, _ = windows.GetWindowThreadProcessId(hwnd, &owner)
		if owner == pid {
			var name [64]uint16
			if _, e := windows.GetClassName(hwnd, &name[0], 64); e == nil && windows.UTF16ToString(name[:]) == "SystrayClass" {
				tray = hwnd
			}
		}
		return 1
	})
	_ = windows.EnumWindows(cb, nil)
	if tray == 0 {
		return errors.New("close the headless client first")
	}
	postMessage.Call(uintptr(tray), 16, 0, 0)
	if result, e := windows.WaitForSingleObject(proc, 12000); e != nil || result != 0 {
		return errors.New("old client is still running; update cancelled")
	}
	return nil
}

func installClient(args []string) error {
	fs := flag.NewFlagSet("install", flag.ContinueOnError)
	value := fs.Uint("port", defaultPort, "local loopback port")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *value == 0 || *value > 65535 {
		return errors.New("invalid port")
	}
	port := uint16(*value)
	base := os.Getenv("LOCALAPPDATA")
	if !filepath.IsAbs(base) {
		return errors.New("missing LOCALAPPDATA")
	}
	dir := filepath.Join(base, "Programs", "Meshport")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	target := filepath.Join(dir, "meshport.exe")
	current, err := os.Executable()
	if err != nil {
		return err
	}
	c := common{data: defaultDataDir(), listen: fmt.Sprintf("127.0.0.1:%d", port)}
	if strings.EqualFold(current, target) {
		return run([]string{"--listen", c.listen})
	}
	stage, err := os.CreateTemp(dir, "update-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(stage.Name())
	src, err := os.Open(current)
	if err != nil {
		stage.Close()
		return err
	}
	_, err = io.Copy(stage, src)
	src.Close()
	if err == nil {
		err = stage.Sync()
	}
	if e := stage.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	if err = stopInstalled(c, port); err != nil {
		return err
	}
	previous := target + ".previous"
	_, stat := os.Stat(target)
	if stat != nil && !os.IsNotExist(stat) {
		return stat
	}
	if stat == nil {
		if err = os.Rename(target, previous); err != nil {
			return err
		}
	}
	rollback := func() {
		if stat == nil {
			if os.Rename(previous, target) == nil {
				_ = exec.Command(target, "--listen", c.listen).Start()
			}
		}
	}
	if err = os.Rename(stage.Name(), target); err != nil {
		rollback()
		return err
	}
	cmd := exec.Command(target, "--listen", c.listen)
	if err = cmd.Start(); err != nil {
		rollback()
		return err
	}
	defer cmd.Process.Release()
	for i := 0; i < 100; i++ {
		if owner, e := listenerPID(port); e == nil && owner == uint32(cmd.Process.Pid) && running(c.listen) {
			_ = createStartMenuShortcut(target) // non-fatal if skipped
			return nil
		}
		time.Sleep(100 * time.Millisecond)
	}
	if h, e := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(cmd.Process.Pid)); e == nil {
		result, _ := windows.WaitForSingleObject(h, 0)
		windows.CloseHandle(h)
		if result == 0 {
			rollback()
		}
	} else if errors.Is(e, windows.ERROR_INVALID_PARAMETER) {
		rollback()
	}
	return errors.New("new client did not report ready; check Meshport before retrying")
}
