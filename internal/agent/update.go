package agent

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
)

type releaseAsset struct {
	Name string `json:"name"`
	URL  string `json:"browser_download_url"`
}
type publicRelease struct {
	Tag    string         `json:"tag_name"`
	Draft  bool           `json:"draft"`
	Assets []releaseAsset `json:"assets"`
}
type updateInfo struct {
	Version string `json:"version"`
	URL     string `json:"url,omitempty"`
}

var releasePattern = regexp.MustCompile(`^([0-9]{4})\.([0-9]{1,2})\.([0-9]{1,2})(?:-(astra|beta)\.([0-9]{1,9}))?$`)

func newerRelease(candidate, current string) bool {
	a, b := releasePattern.FindStringSubmatch(candidate), releasePattern.FindStringSubmatch(current)
	if a == nil || b == nil {
		return false
	}
	for _, j := range []int{1, 2, 3, 4, 5} {
		if j == 4 {
			if a[j] != b[j] {
				return a[j] == ""
			}
			continue
		}
		x, _ := strconv.Atoi(a[j])
		y, _ := strconv.Atoi(b[j])
		if x != y {
			return x > y
		}
	}
	return false
}
func selectUpdate(items []publicRelease, current, platform, arch string) updateInfo {
	best := updateInfo{Version: current}
	for _, r := range items {
		v := strings.TrimPrefix(r.Tag, "v")
		if r.Draft || r.Tag != "v"+v || !newerRelease(v, best.Version) {
			continue
		}
		name := "meshport-desktop-" + v + "-" + platform + "-" + arch
		switch platform {
		case "android":
			name = "meshport-android-" + v + "-universal.apk"
		case "windows":
			name += ".zip"
		case "linux":
			name += ".tar.gz"
		default:
			continue
		}
		expected := "https://github.com/LE-saber/Meshport/releases/download/" + r.Tag + "/" + name
		for _, asset := range r.Assets {
			if asset.Name == name && asset.URL == expected {
				best = updateInfo{Version: v, URL: expected}
			}
		}
	}
	return best
}

// User-initiated only. No credentials or client identifiers are sent to GitHub.
func (a *Agent) hCheckUpdate(w http.ResponseWriter, r *http.Request) (any, error) {
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.github.com/repos/LE-saber/Meshport/releases?per_page=25", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, errors.New("release feed unavailable")
	}
	var items []publicRelease
	if err = json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&items); err != nil {
		return nil, err
	}
	return selectUpdate(items, a.opt.Version, a.opt.Platform, runtime.GOARCH), nil
}
