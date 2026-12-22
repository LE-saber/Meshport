package api

import (
	"database/sql"
	"encoding/base64"
	"errors"
	"github.com/skip2/go-qrcode"
	"strings"
)

func (s *Server) hPutKeyBackup(c *Ctx) error {
	if !s.secureRequest(c.R) {
		return forbidden("HTTPS required")
	}
	var req struct {
		Code     string `json:"code"`
		Identity string `json:"identity_public"`
		Box      string `json:"box_public"`
	}
	if err := c.Bind(&req); err != nil {
		return err
	}
	const prefix = "mprestore1."
	if !strings.HasPrefix(req.Code, prefix) || len(req.Code) > 1600 || strings.ContainsAny(req.Code, "\r\n") {
		return badRequest("invalid backup")
	}
	b, err := base64.RawURLEncoding.Strict().DecodeString(req.Code[len(prefix):])
	if err != nil || len(b) < 128 || req.Box == "" {
		return badRequest("invalid backup")
	}
	d := c.P.Device
	res, err := s.db.Exec("UPDATE devices SET encrypted_backup=? WHERE id=? AND pubkey=? AND box_pubkey=? AND status='active'", req.Code, d.ID, req.Identity, req.Box)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return conflict("device key mismatch")
	}
	c.Audit("device.backup", "device", d.ID, nil)
	return c.OK(map[string]bool{"saved": true})
}

func (s *Server) hRecoveryQR(c *Ctx) error {
	c.W.Header().Set("Cache-Control", "no-store")
	var code string
	id := c.Param("id")
	err := s.db.QueryRow("SELECT encrypted_backup FROM devices WHERE id=? AND status='active' AND encrypted_backup<>''", id).Scan(&code)
	if errors.Is(err, sql.ErrNoRows) {
		return notFoundErr("encrypted backup")
	}
	if err != nil {
		return err
	}
	png, err := qrcode.Encode(code, qrcode.Medium, 640)
	if err != nil {
		return err
	}
	c.Audit("device.recovery_qr", "device", id, nil)
	return c.OK(map[string]string{"code": code, "qr_png": "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)})
}
