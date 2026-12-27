package api

import (
	"net"
	"strings"
	"sync"
	"time"

	"meshport/internal/store"
)

// ACL caches allow/deny CIDR rules and temporary brute-force blocks.
//
//   - deny rules block every request (API, WebSocket, frpc logins, visitors of published services)
//   - allow rules, when present, restrict console/API-token access to those networks;
//     devices are not affected so phones on mobile networks keep working
type subjectFailState struct {
	fails []time.Time
	until time.Time
}

type ACL struct {
	db       *store.DB
	mu       sync.RWMutex
	deny     []*net.IPNet
	allow    []*net.IPNet
	temp     map[string]time.Time
	subjects map[string]subjectFailState
}

func newACL(db *store.DB) *ACL {
	return &ACL{db: db, temp: map[string]time.Time{}, subjects: map[string]subjectFailState{}}
}

func ParseCIDR(s string) (*net.IPNet, error) {
	s = strings.TrimSpace(s)
	if !strings.Contains(s, "/") {
		if strings.Contains(s, ":") {
			s += "/128"
		} else {
			s += "/32"
		}
	}
	_, n, err := net.ParseCIDR(s)
	return n, err
}

func (a *ACL) Reload() error {
	rows, err := a.db.Query(`SELECT action, cidr FROM acl_rules`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var deny, allow []*net.IPNet
	for rows.Next() {
		var action, cidr string
		if err := rows.Scan(&action, &cidr); err != nil {
			return err
		}
		n, err := ParseCIDR(cidr)
		if err != nil {
			continue
		}
		if action == "deny" {
			deny = append(deny, n)
		} else {
			allow = append(allow, n)
		}
	}
	a.mu.Lock()
	a.deny, a.allow = deny, allow
	a.mu.Unlock()
	return rows.Err()
}

func contains(list []*net.IPNet, ip net.IP) bool {
	for _, n := range list {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}

// Denied reports whether ip is on the deny list.
func (a *ACL) Denied(ipStr string) bool {
	ip := net.ParseIP(ipStr)
	if ip == nil {
		return false
	}
	a.mu.RLock()
	defer a.mu.RUnlock()
	return contains(a.deny, ip)
}

// AllowedConsole applies the allow list to console users and API tokens.
func (a *ACL) AllowedConsole(ipStr string) bool {
	a.mu.RLock()
	defer a.mu.RUnlock()
	if len(a.allow) == 0 {
		return true
	}
	ip := net.ParseIP(ipStr)
	return ip != nil && (ip.IsLoopback() || contains(a.allow, ip))
}

// Block temporarily refuses logins from an address.
func (a *ACL) Block(ip string, d time.Duration) {
	a.mu.Lock()
	a.temp[ip] = time.Now().Add(d)
	a.mu.Unlock()
}

func (a *ACL) Blocked(ip string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	until, ok := a.temp[ip]
	if !ok {
		return false
	}
	if time.Now().After(until) {
		delete(a.temp, ip)
		return false
	}
	return true
}

// TempBlocks lists active temporary blocks and removes expired entries.
func (a *ACL) TempBlocks() map[string]time.Time {
	a.mu.Lock()
	defer a.mu.Unlock()
	out := map[string]time.Time{}
	now := time.Now()
	for ip, t := range a.temp {
		if t.After(now) {
			out[ip] = t
		} else {
			delete(a.temp, ip)
		}
	}
	return out
}

func (a *ACL) Unblock(ip string) {
	a.mu.Lock()
	delete(a.temp, ip)
	a.mu.Unlock()
}

// SubjectBlocked reports whether a login subject (e.g. "user:admin" or "device:dev_x")
// is temporarily blocked after repeated failures.
func (a *ACL) SubjectBlocked(subject string) bool {
	if subject == "" {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	st, ok := a.subjects[subject]
	if !ok || st.until.IsZero() {
		return false
	}
	if time.Now().After(st.until) {
		st.until = time.Time{}
		if len(st.fails) == 0 {
			delete(a.subjects, subject)
		} else {
			a.subjects[subject] = st
		}
		return false
	}
	return true
}

// RecordSubjectFail records a failed authentication attempt for subject and blocks it
// when failures within window reach limit. It returns true when the subject is blocked.
func (a *ACL) RecordSubjectFail(subject string, limit int, window, blockDur time.Duration) bool {
	if subject == "" || limit <= 0 {
		return false
	}
	now := time.Now()
	cutoff := now.Add(-window)
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.subjects == nil {
		a.subjects = map[string]subjectFailState{}
	}
	st := a.subjects[subject]
	kept := st.fails[:0]
	for _, ts := range st.fails {
		if !ts.Before(cutoff) {
			kept = append(kept, ts)
		}
	}
	kept = append(kept, now)
	st.fails = kept
	if len(st.fails) >= limit {
		st.until = now.Add(blockDur)
		a.subjects[subject] = st
		return true
	}
	a.subjects[subject] = st
	return !st.until.IsZero() && now.Before(st.until)
}

// ClearSubjectFail removes failure history and any temporary block for subject.
func (a *ACL) ClearSubjectFail(subject string) {
	if subject == "" {
		return
	}
	a.mu.Lock()
	delete(a.subjects, subject)
	a.mu.Unlock()
}

// SubjectBlocks lists currently blocked subjects and removes expired entries.
func (a *ACL) SubjectBlocks() map[string]time.Time {
	a.mu.Lock()
	defer a.mu.Unlock()
	out := map[string]time.Time{}
	now := time.Now()
	for subj, st := range a.subjects {
		if !st.until.IsZero() && st.until.After(now) {
			out[subj] = st.until
		} else if len(st.fails) == 0 {
			delete(a.subjects, subj)
		} else if !st.until.IsZero() {
			st.until = time.Time{}
			a.subjects[subj] = st
		}
	}
	return out
}

// SweepExpired prunes expired temporary IP and subject blocks and stale failure windows.
func (a *ACL) SweepExpired() {
	now := time.Now()
	failCutoff := now.Add(-15 * time.Minute)
	a.mu.Lock()
	defer a.mu.Unlock()
	for ip, t := range a.temp {
		if !t.After(now) {
			delete(a.temp, ip)
		}
	}
	for subj, st := range a.subjects {
		if !st.until.IsZero() && !st.until.After(now) {
			st.until = time.Time{}
		}
		kept := st.fails[:0]
		for _, ts := range st.fails {
			if !ts.Before(failCutoff) {
				kept = append(kept, ts)
			}
		}
		st.fails = kept
		if st.until.IsZero() && len(st.fails) == 0 {
			delete(a.subjects, subj)
		} else {
			a.subjects[subj] = st
		}
	}
}

func parseIP(s string) net.IP { return net.ParseIP(s) }

func isLoopback(s string) bool {
	ip := net.ParseIP(s)
	return ip != nil && ip.IsLoopback()
}
