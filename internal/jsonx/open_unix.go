//go:build darwin || linux

package jsonx

import (
	"os"
	"syscall"
)

func openReadNoBlock(path string) (*os.File, error) {
	return os.OpenFile(path, os.O_RDONLY|syscall.O_NONBLOCK, 0)
}
