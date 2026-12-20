//go:build windows

package sandbox

func processAlive(pid int) bool {
	return false
}
