//go:build windows

package sessions

import (
	"errors"
	"syscall"
)

// isCrossDevice reports whether err came from renaming across drives.
func isCrossDevice(err error) bool {
	var errno syscall.Errno
	return errors.As(err, &errno) && errno == 17
}
