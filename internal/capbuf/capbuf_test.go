package capbuf

import "testing"

func TestBufferLimitsOutputAndMarksTruncation(t *testing.T) {
	var b Buffer
	b.Limit = 5
	if n, err := b.Write([]byte("hello world")); err != nil || n != 11 {
		t.Fatalf("write = %d, %v", n, err)
	}
	if b.String() != "hello" || !b.Truncated() {
		t.Fatalf("buffer = %q truncated=%v", b.String(), b.Truncated())
	}
	if b.WithMarker() != "hello\n[output truncated]" {
		t.Fatalf("marked = %q", b.WithMarker())
	}
	if b.Len() != 5 {
		t.Fatalf("len = %d", b.Len())
	}

	var small Buffer
	small.Limit = 8
	if _, err := small.Write([]byte("ok")); err != nil {
		t.Fatal(err)
	}
	if small.String() != "ok" || small.Truncated() || small.WithMarker() != "ok" {
		t.Fatalf("small buffer = %q truncated=%v", small.String(), small.Truncated())
	}
}
