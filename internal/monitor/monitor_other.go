//go:build !linux

package monitor

func readCPU() (idle, total uint64, ok bool) { return 0, 0, false }

func readMem() (used, total uint64, ok bool) { return 0, 0, false }

func readNet() (rx, tx uint64, ok bool) { return 0, 0, false }

func readLoad() (float64, bool) { return 0, false }

func readDisk(string) (usedPct, freeGB float64, ok bool) { return 0, 0, false }
