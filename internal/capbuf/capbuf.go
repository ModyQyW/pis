// Package capbuf keeps a bounded head of command output while reporting
// every write as accepted, so a large stream is discarded instead of
// buffered in memory.
package capbuf

import "bytes"

// Buffer stores at most Limit bytes. Additional writes are counted as
// accepted and mark the buffer as truncated.
type Buffer struct {
	buf       bytes.Buffer
	Limit     int
	truncated bool
}

func (b *Buffer) Write(p []byte) (int, error) {
	total := len(p)
	if b.Limit <= 0 {
		if total > 0 {
			b.truncated = true
		}
		return total, nil
	}
	room := b.Limit - b.buf.Len()
	if room > 0 {
		if len(p) > room {
			_, _ = b.buf.Write(p[:room])
			b.truncated = true
		} else {
			_, _ = b.buf.Write(p)
		}
	} else if total > 0 {
		b.truncated = true
	}
	return total, nil
}

// Len returns the stored byte count.
func (b *Buffer) Len() int { return b.buf.Len() }

// Truncated reports whether the input exceeded Limit.
func (b *Buffer) Truncated() bool { return b.truncated }

// String returns the stored text without a truncation marker.
func (b *Buffer) String() string { return b.buf.String() }

// WithMarker returns the stored text and adds the truncation marker when the
// input was cut.
func (b *Buffer) WithMarker() string {
	if b.truncated {
		return b.buf.String() + "\n[output truncated]"
	}
	return b.buf.String()
}
