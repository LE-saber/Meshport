//go:build linux

package monitor

import (
	"bufio"
	"os"
	"strconv"
	"strings"
	"syscall"
)

func readCPU() (idle, total uint64, ok bool) {
	f, err := os.Open("/proc/stat")
	if err != nil {
		return
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	if !sc.Scan() {
		return
	}
	fields := strings.Fields(sc.Text())
	if len(fields) < 5 || fields[0] != "cpu" {
		return
	}
	for i, s := range fields[1:] {
		v, _ := strconv.ParseUint(s, 10, 64)
		total += v
		if i == 3 || i == 4 { // idle + iowait
			idle += v
		}
	}
	return idle, total, true
}

func readMem() (used, total uint64, ok bool) {
	hostUsed, hostTotal, hostOK := readProcMeminfo()
	if cgUsed, cgTotal, cgOK := readCgroupV2Mem(); cgOK {
		if hostOK && hostTotal > 0 && cgTotal > hostTotal {
			cgTotal = hostTotal
		}
		if cgUsed > cgTotal {
			cgUsed = cgTotal
		}
		return cgUsed, cgTotal, true
	}
	return hostUsed, hostTotal, hostOK
}

func readCgroupV2Mem() (used, total uint64, ok bool) {
	maxRaw, err := os.ReadFile("/sys/fs/cgroup/memory.max")
	if err != nil {
		return
	}
	maxStr := strings.TrimSpace(string(maxRaw))
	if maxStr == "" || maxStr == "max" {
		return
	}
	limit, err := strconv.ParseUint(maxStr, 10, 64)
	if err != nil || limit == 0 {
		return
	}
	curRaw, err := os.ReadFile("/sys/fs/cgroup/memory.current")
	if err != nil {
		return
	}
	cur, err := strconv.ParseUint(strings.TrimSpace(string(curRaw)), 10, 64)
	if err != nil {
		return
	}
	return cur, limit, true
}

func readProcMeminfo() (used, total uint64, ok bool) {
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return
	}
	defer f.Close()
	var avail uint64
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		k, v, _ := strings.Cut(sc.Text(), ":")
		n, _ := strconv.ParseUint(strings.TrimSuffix(strings.TrimSpace(v), " kB"), 10, 64)
		switch k {
		case "MemTotal":
			total = n * 1024
		case "MemAvailable":
			avail = n * 1024
		}
	}
	if total == 0 {
		return
	}
	return total - avail, total, true
}

func readNet() (rx, tx uint64, ok bool) {
	f, err := os.Open("/proc/net/dev")
	if err != nil {
		return
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		name, rest, found := strings.Cut(sc.Text(), ":")
		if !found {
			continue
		}
		name = strings.TrimSpace(name)
		if name == "lo" {
			continue
		}
		fs := strings.Fields(rest)
		if len(fs) < 9 {
			continue
		}
		r, _ := strconv.ParseUint(fs[0], 10, 64)
		t, _ := strconv.ParseUint(fs[8], 10, 64)
		rx += r
		tx += t
		ok = true
	}
	return
}

func readLoad() (float64, bool) {
	b, err := os.ReadFile("/proc/loadavg")
	if err != nil {
		return 0, false
	}
	fs := strings.Fields(string(b))
	if len(fs) == 0 {
		return 0, false
	}
	v, err := strconv.ParseFloat(fs[0], 64)
	return v, err == nil
}

func readDisk(dir string) (usedPct, freeGB float64, ok bool) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(dir, &st); err == nil && st.Blocks > 0 {
		total := float64(st.Blocks) * float64(st.Bsize)
		free := float64(st.Bavail) * float64(st.Bsize)
		return round1((total - free) / total * 100), round1(free / 1e9), true
	}
	return 0, 0, false
}
