package prompt

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// Limits for images sent with a prompt.
const (
	MaxImages     = 4
	MaxImageBytes = 5 << 20 // decoded size of one image
	// MaxBody bounds a whole request body: the prompt, every image as base64, and the JSON around them.
	MaxBody = MaxPrompt + MaxImages*(MaxImageBytes*4/3+4) + 64<<10
	// MaxBudgetUSD is the highest spending cap a run may set.
	MaxBudgetUSD = 1000
)

// Efforts are the effort levels Claude Code accepts.
var Efforts = []string{"low", "medium", "high", "xhigh", "max"}

// ModelAliases always name the latest model of a family.
var ModelAliases = []string{"fable", "opus", "sonnet", "haiku"}

var (
	fullModel  = regexp.MustCompile(`^claude-[a-z0-9][a-z0-9.-]{0,63}(\[1m\])?$`)
	imageTypes = map[string]bool{"image/png": true, "image/jpeg": true, "image/gif": true, "image/webp": true}
)

// Image is one attachment as the UI sends it.
type Image struct {
	MediaType string `json:"media_type"`
	Data      string `json:"data"` // standard base64, no data: prefix
}

// options are the checked extras of a request, ready to become arguments and the stdin message.
type options struct {
	model, effort string
	budget        float64
	images        []Image
}

func parseOptions(req Request) (options, error) {
	o := options{model: strings.TrimSpace(req.Model), effort: req.Effort, budget: req.BudgetUSD}
	if o.model != "" && !contains(ModelAliases, o.model) && !fullModel.MatchString(o.model) {
		return o, invalid("model must be one of %s or a full Claude model name", strings.Join(ModelAliases, ", "))
	}
	if o.effort != "" && !contains(Efforts, o.effort) {
		return o, invalid("effort must be one of %s", strings.Join(Efforts, ", "))
	}
	if o.budget < 0 || o.budget > MaxBudgetUSD || (o.budget > 0 && o.budget < 0.01) {
		return o, invalid("the spending cap must be between $0.01 and $%d", MaxBudgetUSD)
	}
	if len(req.Images) > MaxImages {
		return o, invalid("at most %d images can be attached", MaxImages)
	}
	for i, img := range req.Images {
		if !imageTypes[img.MediaType] {
			return o, invalid("image %d must be PNG, JPEG, GIF or WebP", i+1)
		}
		if base64.StdEncoding.DecodedLen(len(img.Data)) > MaxImageBytes+3 {
			return o, invalid("image %d is larger than %d MB", i+1, MaxImageBytes>>20)
		}
		raw, err := base64.StdEncoding.DecodeString(img.Data)
		if err != nil || len(raw) == 0 {
			return o, invalid("image %d is not valid base64", i+1)
		}
		if len(raw) > MaxImageBytes {
			return o, invalid("image %d is larger than %d MB", i+1, MaxImageBytes>>20)
		}
		// The bytes must be the kind they claim to be.
		if sniffed := sniffImage(raw); sniffed != img.MediaType {
			return o, invalid("image %d is not a real %s file", i+1, strings.TrimPrefix(img.MediaType, "image/"))
		}
		o.images = append(o.images, img)
	}
	return o, nil
}

// args are the extra command-line arguments; every value has been checked against a fixed pattern.
func (o options) args() []string {
	var a []string
	if o.model != "" {
		a = append(a, "--model", o.model)
	}
	if o.effort != "" {
		a = append(a, "--effort", o.effort)
	}
	if o.budget > 0 {
		a = append(a, "--max-budget-usd", strconv.FormatFloat(o.budget, 'f', 2, 64))
	}
	return a
}

// message is the single stream-json user message written to the agent's stdin: images first, then the text.
func message(prompt string, images []Image) ([]byte, error) {
	type source struct {
		Type      string `json:"type"`
		MediaType string `json:"media_type"`
		Data      string `json:"data"`
	}
	type block struct {
		Type   string  `json:"type"`
		Text   string  `json:"text,omitempty"`
		Source *source `json:"source,omitempty"`
	}
	content := make([]block, 0, len(images)+1)
	for _, img := range images {
		content = append(content, block{Type: "image", Source: &source{Type: "base64", MediaType: img.MediaType, Data: img.Data}})
	}
	content = append(content, block{Type: "text", Text: prompt})
	b, err := json.Marshal(map[string]any{"type": "user", "message": map[string]any{"role": "user", "content": content}})
	if err != nil {
		return nil, fmt.Errorf("prompt: encode message: %w", err)
	}
	return append(b, '\n'), nil
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// sniffImage names an image type from its first bytes, or returns "" for anything else.
func sniffImage(b []byte) string {
	switch {
	case bytes.HasPrefix(b, []byte("\x89PNG\r\n\x1a\n")):
		return "image/png"
	case bytes.HasPrefix(b, []byte{0xFF, 0xD8, 0xFF}):
		return "image/jpeg"
	case bytes.HasPrefix(b, []byte("GIF87a")), bytes.HasPrefix(b, []byte("GIF89a")):
		return "image/gif"
	case len(b) >= 12 && bytes.Equal(b[:4], []byte("RIFF")) && bytes.Equal(b[8:12], []byte("WEBP")):
		return "image/webp"
	}
	return ""
}
