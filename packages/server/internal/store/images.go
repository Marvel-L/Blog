package store

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

type UploadedImage struct {
	ID            string    `json:"id"`
	Name          string    `json:"name"`
	ContentType   string    `json:"contentType"`
	Bytes         int       `json:"bytes"`
	OriginalBytes int       `json:"originalBytes"`
	Width         int       `json:"width"`
	Height        int       `json:"height"`
	CreatedAt     time.Time `json:"createdAt"`
}

const uploadedImageColumns = `id,name,content_type,octet_length(data),original_bytes,width,height,created_at`

func scanUploadedImage(row pgx.Row) (UploadedImage, error) {
	var v UploadedImage
	err := row.Scan(&v.ID, &v.Name, &v.ContentType, &v.Bytes, &v.OriginalBytes, &v.Width, &v.Height, &v.CreatedAt)
	return v, err
}

func (s *Store) UploadedImages(ctx context.Context, userID string) ([]UploadedImage, error) {
	rows, err := s.Pool.Query(ctx, `SELECT `+uploadedImageColumns+` FROM uploaded_images WHERE user_id=$1 ORDER BY created_at DESC,id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []UploadedImage{}
	for rows.Next() {
		v, err := scanUploadedImage(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, v)
	}
	return result, rows.Err()
}

// Store only the server-encoded image. Per-owner deduplication makes retries
// after a lost response return the same stable URL.
func (s *Store) SaveUploadedImage(ctx context.Context, userID string, v UploadedImage, data []byte) (UploadedImage, error) {
	digest := sha256.Sum256(data)
	return scanUploadedImage(s.Pool.QueryRow(ctx, `INSERT INTO uploaded_images
 (id,user_id,name,content_type,data,digest,original_bytes,width,height)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
 ON CONFLICT(user_id,digest) DO UPDATE SET digest=EXCLUDED.digest
 RETURNING `+uploadedImageColumns, Secret(), userID, v.Name, v.ContentType, data, hex.EncodeToString(digest[:]), v.OriginalBytes, v.Width, v.Height))
}

func (s *Store) UploadedImageData(ctx context.Context, id string) (string, []byte, error) {
	var contentType string
	var data []byte
	err := s.Pool.QueryRow(ctx, `SELECT content_type,data FROM uploaded_images WHERE id=$1`, id).Scan(&contentType, &data)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil, nil
	}
	return contentType, data, err
}
