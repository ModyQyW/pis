//go:build !windows

package sessions

import (
	"errors"
	"syscall"
)

// isCrossDevice reports whether err came from renaming across filesystems.
func isCrossDevice(err error) bool {
	return errors.Is(err, syscall.EXDEV)
}
