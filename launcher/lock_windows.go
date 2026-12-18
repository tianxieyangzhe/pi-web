package main

import (
	"errors"
	"os"
	"os/exec"
	"syscall"
)

func configureNode(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
}

func acquire() (*os.File, error) {
	name, err := syscall.UTF16PtrFromString(".piweb.lock")
	if err != nil {
		return nil, err
	}
	h, err := syscall.CreateFile(name, syscall.GENERIC_READ|syscall.GENERIC_WRITE, 0, nil, syscall.OPEN_ALWAYS, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if errors.Is(err, syscall.Errno(32)) {
		return nil, nil
	} // ERROR_SHARING_VIOLATION
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(h), ".piweb.lock"), nil
}
