package api

import (
	"database/sql"
	"encoding/base64"
	"errors"
	"strings"
	"time"

	"github.com/skip2/go-qrcode"
	"meshport/internal/auth"
	"meshport/internal/store"
	"meshport/pkg/enrollment"
)

// Legacy Android clients cannot export private keys. An authenticated
// administrator may rebind an offline record, never retrieve those keys.
func (s *Server) hMigration(c *Ctx) error {
	c.W.Header().Set("Cache-Control", "no-store")
	if s.enrollmentPin == "" || c.P.Kind != "user" || c.P.User == nil {
		return forbidden("secure enrollment and administrator session required")
	}
	if err := s.loginGuard(c); err != nil {
		return err
	}
	var req struct{ Password, TOTP, DID string }
	if err := c.Bind(&req); err != nil {
		return err
	}
	u := c.P.User
	pwOK := auth.CheckPassword(u.PasswordHash, req.Password)
	mfaOK := !u.MFAEnabled
	if pwOK && u.MFAEnabled {
		mfaOK, _ = s.verifyUserTOTP(u, req.TOTP, true)
	}
	if !pwOK || !mfaOK {
		s.loginRecord("user", u.ID, u.Username, c, false, "migration verification failed", "password")
		return forbidden("administrator verification failed")
	}
	d, err := s.adminDevice(c)
	if err != nil {
		return err
	}
	if d.DID != req.DID || d.Status != "active" || !strings.HasPrefix(strings.ToLower(d.OS), "android") || s.hub.Online(d.ID) {
		return conflict("verify the offline Android device ID")
	}
	tok, hash := auth.NewToken("mpe_move")
	code, err := enrollment.Encode(enrollment.Invitation{Version: 1, Server: s.cfg.EnrollmentURL, Token: tok, Pin: s.enrollmentPin})
	if err != nil {
		return err
	}
	png, err := qrcode.Encode(code, qrcode.Medium, 448)
	if err != nil {
		return err
	}
	exp := time.Now().Unix() + 600
	res, err := s.db.Exec(`INSERT OR REPLACE INTO device_moves(device_id,token_hash,expires_at)
 SELECT id,?,? FROM devices WHERE id=? AND status='active' AND pubkey=? AND encrypted_backup=''`, hash, exp, d.ID, d.PubKey)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return conflict("device changed or already backed up; use recovery")
	}
	c.Audit("device.migration_issued", "device", d.ID, nil)
	return c.OK(map[string]any{"code": code, "qr_png": "data:image/png;base64," + base64.StdEncoding.EncodeToString(png), "expires_at": exp})
}

func (s *Server) consumeMigration(c *Ctx, next *store.Device, token string) error {
	if !s.secureRequest(c.R) {
		return forbidden("HTTPS required")
	}
	if next.BoxPubKey == "" || !strings.HasPrefix(strings.ToLower(next.OS), "android") {
		return badRequest("Android device with encryption key required")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var id string
	err = tx.QueryRow(`DELETE FROM device_moves WHERE token_hash=? AND expires_at>? RETURNING device_id`, auth.HashToken(token), time.Now().Unix()).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return errf(401, "invalid_enroll_token", "migration expired or used")
	}
	if err != nil {
		return err
	}
	if s.hub.Online(id) {
		return conflict("close the old client first")
	}
	res, err := tx.Exec(`UPDATE devices SET pubkey=?,box_pubkey=?,fingerprint=?,key_created_at=?,key_rotate_required=0,frp_secret=?,os=?,client_version=?,last_ip=?,lan_ip=?,nat_type=''
 WHERE id=? AND status='active' AND encrypted_backup='' AND NOT EXISTS (SELECT 1 FROM devices WHERE pubkey=?)`,
		next.PubKey, next.BoxPubKey, next.Fingerprint, store.Now(), next.FRPSecret, next.OS, next.ClientVersion, next.LastIP, next.LanIP, id, next.PubKey)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return conflict("device changed")
	}
	for _, q := range []string{"DELETE FROM device_tokens WHERE device_id=?", "DELETE FROM device_challenges WHERE device_id=?"} {
		if _, err = tx.Exec(q, id); err != nil {
			return err
		}
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.hub.Kick(id, "device migrated")
	maps, _ := s.db.Mappings("m.device_id=?", id)
	for _, m := range maps {
		s.frp.Kick(m.NodeID, id)
	}
	c.Audit("device.migrated", "device", id, nil)
	s.bus.Publish("device.updated", map[string]string{"id": id})
	full, err := s.db.DeviceByID(id)
	if err != nil {
		return err
	}
	return c.JSON(201, map[string]any{"device": full, "status": full.Status})
}
