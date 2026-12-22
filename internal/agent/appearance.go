package agent

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

type Appearance struct {
	Colors []string `json:"colors"`
	BG     string   `json:"bg"`
	Custom string   `json:"custom"`
	Photo  string   `json:"photo"`
	Large  bool     `json:"large"`
	Font   string   `json:"font"`
}

var hexColor = regexp.MustCompile("^#[0-9a-fA-F]{6}$")

func (v Appearance) valid() bool {
	if len(v.Colors) != 14 || !hexColor.MatchString(v.Custom) || (v.Font != "" && v.Font != "deng") {
		return false
	}
	for _, c := range v.Colors {
		if !hexColor.MatchString(c) {
			return false
		}
	}
	switch v.BG {
	case "photo":
		if v.Photo == "" {
			return false
		}
	case "tide", "base", "black", "white", "grey", "charcoal", "silver", "slate", "custom":
	default:
		return false
	}
	if v.Photo != "" {
		s, ok := strings.CutPrefix(v.Photo, "data:image/jpeg;base64,")
		if !ok || !strings.HasPrefix(s, "/9j/") || strings.Trim(s, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=") != "" {
			return false
		}
	}
	return true
}

// Stored apart from device state so photos never ride along on state events.
func (a *Agent) appearance() (Appearance, error) {
	var v Appearance
	data, err := os.ReadFile(filepath.Join(a.opt.DataDir, "appearance.json"))
	if err != nil {
		return v, err
	}
	if err = json.Unmarshal(data, &v); err != nil || !v.valid() {
		return Appearance{}, errors.New("invalid appearance")
	}
	return v, nil
}

func (a *Agent) hAppearance(w http.ResponseWriter, r *http.Request) (any, error) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == "GET" {
		v, err := a.appearance()
		if errors.Is(err, os.ErrNotExist) {
			return struct{}{}, nil
		}
		return v, err
	}
	var v Appearance
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 3<<20)).Decode(&v) != nil || !v.valid() {
		return nil, errors.New("invalid appearance")
	}
	b, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	a.appearanceMu.Lock()
	defer a.appearanceMu.Unlock()
	if err = writeFileAtomic(filepath.Join(a.opt.DataDir, "appearance.json"), b, 0600); err != nil {
		return nil, err
	}
	a.events.publish("appearance", nil)
	return ok(), nil
}

func (a *Agent) TrayLanguage() string       { return a.st.get().Settings.Language }
func (a *Agent) TrayAppearance() Appearance { v, _ := a.appearance(); v.Photo = ""; return v }
func (a *Agent) CloseWindows()              { a.events.publish("window-close", nil) }
