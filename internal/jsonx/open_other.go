//go:build !darwin && !linux

package jsonx

import "os"

func openReadNoBlock(path string) (*os.File, error) {
	return os.Open(path)
}
