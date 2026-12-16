package prompt

import (
	"encoding/base64"
	"errors"
	"strings"
	"testing"
)

func b64(b []byte) string { return base64.StdEncoding.EncodeToString(b) }

var (
	pngBytes  = append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 16)...)
	jpegBytes = append([]byte{0xFF, 0xD8, 0xFF, 0xE0}, make([]byte, 16)...)
)

func TestParseOptions(t *testing.T) {
	good := []Request{
		{},
		{Model: "sonnet", Effort: "max", BudgetUSD: 0.01},
		{Model: "claude-opus-5-5"},
		{Model: "claude-sonnet-5-5[1m]"},
		{Images: []Image{{MediaType: "image/png", Data: b64(pngBytes)}, {MediaType: "image/jpeg", Data: b64(jpegBytes)}}},
	}
	for _, req := range good {
		if _, err := parseOptions(req); err != nil {
			t.Errorf("%+v: %v", req, err)
		}
	}
	img := func(mt string, raw []byte) []Image { return []Image{{MediaType: mt, Data: b64(raw)}} }
	bad := map[string]Request{
		"flag as model":    {Model: "--dangerously-skip-permissions"},
		"model with space": {Model: "claude opus"},
		"other vendor":     {Model: "gpt-5"},
		"unknown effort":   {Effort: "ultra"},
		"negative budget":  {BudgetUSD: -1},
		"tiny budget":      {BudgetUSD: 0.001},
		"huge budget":      {BudgetUSD: MaxBudgetUSD + 1},
		"svg":              {Images: img("image/svg+xml", []byte("<svg/>"))},
		"lying type":       {Images: img("image/png", jpegBytes)},
		"not base64":       {Images: []Image{{MediaType: "image/png", Data: "%%%"}}},
		"empty":            {Images: []Image{{MediaType: "image/png", Data: ""}}},
		"too many":         {Images: append(append(img("image/png", pngBytes), img("image/png", pngBytes)...), append(img("image/png", pngBytes), append(img("image/png", pngBytes), img("image/png", pngBytes)...)...)...)},
		"too large":        {Images: img("image/png", append(pngBytes, make([]byte, MaxImageBytes)...))},
	}
	for name, req := range bad {
		if _, err := parseOptions(req); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: got %v, want ErrInvalid", name, err)
		}
	}
}

func TestSniffImage(t *testing.T) {
	for want, raw := range map[string][]byte{
		"image/png":  pngBytes,
		"image/jpeg": jpegBytes,
		"image/gif":  []byte("GIF89a......"),
		"image/webp": []byte("RIFF\x00\x00\x00\x00WEBPVP8 "),
		"":           []byte("<svg xmlns='http://www.w3.org/2000/svg'/>"),
	} {
		if got := sniffImage(raw); got != want {
			t.Errorf("sniff %q = %q, want %q", raw[:4], got, want)
		}
	}
}

func TestArgsAndMessage(t *testing.T) {
	o, err := parseOptions(Request{Model: "haiku", BudgetUSD: 3})
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(o.args(), " "); got != "--model haiku --max-budget-usd 3.00" {
		t.Fatalf("args = %q", got)
	}
	if len((options{}).args()) != 0 {
		t.Fatal("no options must add no arguments")
	}
	m, err := message("hi \"there\"\n", nil)
	if err != nil || string(m) != `{"message":{"content":[{"type":"text","text":"hi \"there\"\n"}],"role":"user"},"type":"user"}`+"\n" {
		t.Fatalf("message = %s, %v", m, err)
	}
}
