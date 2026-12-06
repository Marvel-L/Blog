package httpapi

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/Marvel-L/Blog/packages/server/internal/store"
)

const maxUploadedImageBytes = 16 * 1024 * 1024

type imagePersistence interface {
	UploadedImages(context.Context, string) ([]store.UploadedImage, error)
	SaveUploadedImage(context.Context, string, store.UploadedImage, []byte) (store.UploadedImage, error)
	UploadedImageData(context.Context, string) (string, []byte, error)
}

// Bound both the incoming body and the encoded output before persistence.
type imageBuffer struct{ bytes.Buffer }

func (b *imageBuffer) Write(p []byte) (int, error) {
	if len(p) > maxUploadedImageBytes-b.Len() {
		return 0, errors.New("encoded image too large")
	}
	return b.Buffer.Write(p)
}

func encodeUploadedImage(data []byte, contentType string) (store.UploadedImage, []byte, error) {
	var v store.UploadedImage
	info, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "jpeg" && format != "png") ||
		contentType != "image/"+format || info.Width < 1 || info.Height < 1 || info.Width > 1920 || info.Height > 1920 {
		return v, nil, errors.New("invalid compressed image")
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return v, nil, err
	}
	var output imageBuffer
	if format == "jpeg" {
		err = jpeg.Encode(&output, img, &jpeg.Options{Quality: 82})
	} else {
		encoder := png.Encoder{CompressionLevel: png.BestCompression}
		err = encoder.Encode(&output, img)
	}
	v.ContentType, v.Width, v.Height = contentType, info.Width, info.Height
	return v, output.Bytes(), err
}

func (a *API) images(w http.ResponseWriter, r *http.Request) {
	u, err := a.user(r)
	if err != nil {
		failure(w, 503)
		return
	}
	if u == nil {
		failure(w, 401)
		return
	}
	if r.URL.RawQuery != "" {
		failure(w, 400)
		return
	}
	db, ok := a.db.(imagePersistence)
	if !ok {
		failure(w, 503)
		return
	}
	if r.Method == http.MethodGet {
		items, err := db.UploadedImages(r.Context(), u.ID)
		if err != nil {
			failure(w, 503)
			return
		}
		respond(w, 200, map[string]any{"user": u, "images": items})
		return
	}
	// The cookie authenticates; this header only rejects an in-flight upload
	// if the browser has switched to a different account.
	if r.Header.Get("X-Upload-User") != u.ID {
		failure(w, 401)
		return
	}
	name, err := url.PathUnescape(r.Header.Get("X-Image-Name"))
	name = strings.TrimSpace(name)
	originalBytes, sizeErr := strconv.Atoi(r.Header.Get("X-Original-Bytes"))
	contentType := r.Header.Get("Content-Type")
	if err != nil || !utf8.ValidString(name) || utf8.RuneCountInString(name) < 1 || utf8.RuneCountInString(name) > 180 ||
		strings.ContainsFunc(name, unicode.IsControl) || sizeErr != nil || originalBytes < 1 || originalBytes > 40*1024*1024 ||
		(contentType != "image/jpeg" && contentType != "image/png") {
		respond(w, 400, map[string]string{"code": "invalid_image", "error": "请选择有效的 JPEG、PNG 或 WebP 图片重新上传。"})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadedImageBytes)
	data, err := io.ReadAll(r.Body)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			respond(w, 413, map[string]string{"code": "image_too_large", "error": "压缩后的图片不能超过 16MB，请缩小图片后重试。"})
		} else {
			failure(w, 400)
		}
		return
	}
	v, encoded, err := encodeUploadedImage(data, contentType)
	if err != nil {
		respond(w, 400, map[string]string{"code": "invalid_image", "error": "图片处理失败，请通过图片压缩后重新上传。"})
		return
	}
	v.Name, v.OriginalBytes = name, originalBytes
	v, err = db.SaveUploadedImage(r.Context(), u.ID, v, encoded)
	if err != nil {
		failure(w, 503)
		return
	}
	respond(w, 201, map[string]any{"user": u, "image": v})
}

// The unguessable link can be embedded without a session cookie. The owner's
// library and upload endpoint remain authenticated.
func (a *API) imageContent(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !tokenPattern.MatchString(id) || r.URL.RawQuery != "" {
		failure(w, 404)
		return
	}
	db, ok := a.db.(imagePersistence)
	if !ok {
		failure(w, 503)
		return
	}
	contentType, data, err := db.UploadedImageData(r.Context(), id)
	if err != nil {
		failure(w, 503)
		return
	}
	if len(data) == 0 {
		failure(w, 404)
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("X-Robots-Tag", "noindex")
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}
