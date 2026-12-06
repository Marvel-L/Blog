package httpapi

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/Marvel-L/Blog/packages/server/internal/store"
)

func imageFixture(t *testing.T, format string, width, height int) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, width, height))
	img.SetNRGBA(0, 0, color.NRGBA{R: 120, G: 90, B: 180, A: 80})
	var buffer bytes.Buffer
	var err error
	if format == "jpeg" {
		err = jpeg.Encode(&buffer, img, &jpeg.Options{Quality: 95})
	} else {
		err = png.Encode(&buffer, img)
	}
	if err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}

func TestUploadedImageEncoding(t *testing.T) {
	for _, format := range []string{"jpeg", "png"} {
		t.Run(format, func(t *testing.T) {
			data := imageFixture(t, format, 8, 6)
			// Trailing data must never be stored or served with the image.
			v, encoded, err := encodeUploadedImage(append(data, []byte("unprocessed-original-metadata")...), "image/"+format)
			if err != nil || v.Width != 8 || v.Height != 6 || bytes.Contains(encoded, []byte("unprocessed-original-metadata")) {
				t.Fatal("image was not encoded before storage")
			}
			decoded, gotFormat, err := image.Decode(bytes.NewReader(encoded))
			if err != nil || gotFormat != format || decoded.Bounds().Dx() != 8 {
				t.Fatal("encoded output is not a valid image")
			}
			if format == "png" {
				_, _, _, alpha := decoded.At(0, 0).RGBA()
				if alpha != 80*257 {
					t.Fatal("transparent PNG lost its alpha")
				}
			}
		})
	}
	for _, data := range [][]byte{nil, []byte("<svg onload='alert(1)'/>"), imageFixture(t, "png", 1921, 1)} {
		if _, _, err := encodeUploadedImage(data, "image/png"); err == nil {
			t.Fatal("invalid or uncompressed image accepted")
		}
	}
	if _, _, err := encodeUploadedImage(imageFixture(t, "png", 8, 8), "image/jpeg"); err == nil {
		t.Fatal("forged MIME type accepted")
	}
	var bounded imageBuffer
	if _, err := bounded.Write(make([]byte, maxUploadedImageBytes)); err != nil {
		t.Fatal(err)
	}
	if _, err := bounded.Write([]byte{0}); err == nil {
		t.Fatal("encoded output exceeded the storage limit")
	}
}

func imageUploadRequest(f *fixture, cookie, owner, contentType string, data []byte) *httptest.ResponseRecorder {
	r := httptest.NewRequest(http.MethodPost, "/api/v1/images", bytes.NewReader(data))
	r.RemoteAddr = "127.0.0.1:1234"
	r.Header.Set("Cookie", cookie)
	r.Header.Set("Origin", cfg.Origin)
	r.Header.Set("Content-Type", contentType)
	r.Header.Set("X-Upload-User", owner)
	r.Header.Set("X-Image-Name", url.PathEscape("我的配图 + 1.png"))
	r.Header.Set("X-Original-Bytes", strconv.Itoa(len(data)))
	w := httptest.NewRecorder()
	f.handler.ServeHTTP(w, r)
	return w
}

func TestUploadedImagesPersistenceAccessAndLinks(t *testing.T) {
	f := setup(t)
	alice := f.login(t, "")
	owner := resumeOwner(t, f, alice)
	data := imageFixture(t, "png", 16, 12)
	requireStatus(t, f.request("GET", "/api/v1/images", "", "", ""), 401)
	requireStatus(t, imageUploadRequest(f, "", owner, "image/png", data), 401)
	requireStatus(t, imageUploadRequest(f, alice, "other-account", "image/png", data), 401)
	requireStatus(t, f.request("POST", "/api/v1/images", alice, "", "https://evil.example"), 403)

	w := imageUploadRequest(f, alice, owner, "image/png", data)
	requireStatus(t, w, 201)
	var result struct {
		User  store.User          `json:"user"`
		Image store.UploadedImage `json:"image"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if !tokenPattern.MatchString(result.Image.ID) || result.Image.Name != "我的配图 + 1.png" || result.Image.Bytes < 1 {
		t.Fatal("upload did not return stable image metadata")
	}
	retry := imageUploadRequest(f, alice, owner, "image/png", data)
	requireStatus(t, retry, 201)
	if !strings.Contains(retry.Body.String(), result.Image.ID) || count(t, f.db, "uploaded_images") != 1 {
		t.Fatal("retry created another image")
	}
	// A fresh API instance reads the persisted metadata and bytes.
	f.handler = New(cfg, f.db, nil)
	w = f.request("GET", "/api/v1/images", alice, "", "")
	requireStatus(t, w, 200)
	if !strings.Contains(w.Body.String(), result.Image.ID) || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("private library was not persisted or is cacheable")
	}
	link := "/api/v1/images/" + result.Image.ID
	w = f.request("GET", link, "", "", "")
	requireStatus(t, w, 200)
	if w.Header().Get("Content-Type") != "image/png" || w.Body.Len() != result.Image.Bytes ||
		!strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
		t.Fatal("copyable image link did not serve stored bytes")
	}
	requireStatus(t, f.request("HEAD", link, "", "", ""), 200)
	if f.request("HEAD", link, "", "", "").Body.Len() != 0 {
		t.Fatal("HEAD returned image bytes")
	}
	requireStatus(t, f.request("GET", "/api/v1/images/"+store.Secret(), "", "", ""), 404)

	// A password-only user may upload, but cannot enumerate another library.
	bob := accountRegister(t, f, "image_bob")
	bobID := resumeOwner(t, f, bob)
	w = f.request("GET", "/api/v1/images", bob, "", "")
	requireStatus(t, w, 200)
	if strings.Contains(w.Body.String(), result.Image.ID) || !strings.Contains(w.Body.String(), `"images":[]`) {
		t.Fatal("image library leaked between accounts")
	}
	requireStatus(t, imageUploadRequest(f, bob, owner, "image/png", data), 401)
	requireStatus(t, imageUploadRequest(f, bob, bobID, "image/png", data), 201)
	if count(t, f.db, "uploaded_images") != 2 {
		t.Fatal("deduplication leaked across owners")
	}
	requireStatus(t, f.request("POST", "/api/v1/auth/logout", alice, "", cfg.Origin), 204)
	requireStatus(t, imageUploadRequest(f, alice, owner, "image/png", data), 401)
}

func TestUploadedImagesRejectBeforePersistence(t *testing.T) {
	f := setup(t)
	cookie := f.login(t, "")
	owner := resumeOwner(t, f, cookie)
	for _, test := range []struct {
		mime string
		data []byte
	}{
		{"image/svg+xml", []byte("<svg/>")},
		{"image/png", []byte("not an image")},
		{"image/jpeg", imageFixture(t, "png", 12, 12)},
		{"image/png", imageFixture(t, "png", 1921, 1)},
	} {
		requireStatus(t, imageUploadRequest(f, cookie, owner, test.mime, test.data), 400)
	}
	tooLarge := make([]byte, maxUploadedImageBytes+1)
	requireStatus(t, imageUploadRequest(f, cookie, owner, "image/png", tooLarge), 413)
	if count(t, f.db, "uploaded_images") != 0 {
		t.Fatal("unprocessed or invalid image reached persistence")
	}
}
