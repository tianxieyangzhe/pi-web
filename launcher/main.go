package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const portFile = ".piweb.port"
const stopFile = ".piweb.stop"
const focusFile = ".piweb.focus"

// Closing the parent's pipe also requests shutdown if the launcher disappears.
const entry = `
const fs = require('node:fs');
const release = JSON.parse(fs.readFileSync('release.json','utf8'));
if (release.platform !== process.platform || release.arch !== process.arch ||
    String(release.nodeModulesABI) !== process.versions.modules) {
  throw Error('Node.js platform, architecture or ABI differs from release.json');
}
// Next waits for active connections on shutdown. EventSource never ends by itself.
const streams = new Set();
let closing = false;
require('node:diagnostics_channel').subscribe('http.server.request.start', ({request, response}) => {
  if (request.method !== 'GET' || !request.url.split('?')[0].endsWith('/events')) return;
  if (closing) return response.destroy();
  streams.add(response);
  response.once('close', () => streams.delete(response));
});
process.stdin.once('end', () => {
  closing = true;
  for (const stream of streams) stream.destroy();
  if (!process.emit('SIGTERM', 'SIGTERM')) process.exit(0);
});
process.stdin.resume();
require('./server.js');`

func address(port string) string { return "127.0.0.1:" + port }
func validPort(s string) bool {
	n, err := strconv.Atoi(s)
	return err == nil && n > 0 && n <= 65535 && strconv.Itoa(n) == s
}
func run() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	root := filepath.Dir(exe)
	if runtime.GOOS == "darwin" && filepath.Base(root) == "MacOS" && filepath.Base(filepath.Dir(root)) == "Contents" {
		root = filepath.Clean(filepath.Join(root, "../../.."))
	}
	if err = os.Chdir(root); err != nil {
		return err
	}
	action := "start"
	if len(os.Args) > 1 {
		action = os.Args[1]
	}
	if action != "start" && action != "status" && action != "stop" {
		return errors.New("用法: PiWeb [start|status|stop]")
	}
	lock, err := acquire()
	if err != nil {
		return err
	}
	if lock == nil {
		if action == "stop" {
			return os.WriteFile(stopFile, nil, 0600)
		}
		if action == "start" {
			return os.WriteFile(focusFile, nil, 0600)
		}
		data, _ := os.ReadFile(portFile)
		port := string(data)
		if !validPort(port) {
			fmt.Println("Pi Web 正在启动或退出")
			return nil
		}
		fmt.Println("Pi Web 运行中", address(port))
		return nil
	}
	defer lock.Close()
	if action != "start" {
		fmt.Println("Pi Web 未运行")
		return nil
	}
	for _, file := range []string{portFile, stopFile, focusFile} {
		if err = os.Remove(file); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	defer os.Remove(portFile)
	defer os.Remove(stopFile)
	defer os.Remove(focusFile)
	return desktop(root)
}

func serve(ctx context.Context, root string, loaded func(string)) error {
	node := filepath.Join(root, "runtime", "node", "node")
	if runtime.GOOS == "windows" {
		node += ".exe"
	}
	for _, file := range []string{node, "server.js", "release.json", "node_modules/next/package.json"} {
		if _, err := os.Stat(file); err != nil {
			return err
		}
	}
	port := os.Getenv("PI_WEB_PORT")
	if port == "" {
		port = "3000"
	}
	if !validPort(port) {
		return errors.New("PI_WEB_PORT 无效")
	}
	listener, err := net.Listen("tcp4", address(port))
	if err != nil {
		return fmt.Errorf("端口不可用，请设置 PI_WEB_PORT: %w", err)
	}
	listener.Close()
	cmd := exec.Command(node, "-e", entry)
	cmd.Dir = root
	paths := []string{filepath.Dir(node), filepath.Join(root, "runtime", "bin")}
	paths = append(paths, filepath.SplitList(os.Getenv("PATH"))...)
	if runtime.GOOS == "darwin" {
		paths = append(paths, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin")
	}
	cmd.Env = append(os.Environ(), "HOSTNAME=127.0.0.1", "PORT="+port, "INIT_CWD="+root, "NODE_ENV=production", "PATH="+strings.Join(paths, string(os.PathListSeparator)))
	configureNode(cmd)
	log, err := os.OpenFile(".piweb-server.log", os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0600)
	if err != nil {
		return err
	}
	defer log.Close()
	cmd.Stdout = log
	cmd.Stderr = log
	pipe, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	defer pipe.Close()
	started := time.Now()
	if err = cmd.Start(); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait(); close(done) }()
	defer func() {
		os.Remove(portFile)
		shutdown := time.Now()
		pipe.Close()
		select {
		case <-done:
		case <-time.After(15 * time.Second):
			fmt.Fprintln(log, "[desktop] Shutdown timed out")
			cmd.Process.Kill()
			<-done
		}
		fmt.Fprintf(log, "[desktop] Shutdown in %s\n", time.Since(shutdown).Round(time.Millisecond))
	}()
	ticker := time.NewTicker(40 * time.Millisecond)
	defer ticker.Stop()
	deadline := time.Now().Add(90 * time.Second)
	client := http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for {
		select {
		case err := <-done:
			if err != nil {
				return fmt.Errorf("Node.js 进程退出，查看 .piweb-server.log (%w)", err)
			}
			return errors.New("Node.js 服务已经退出")
		case <-ctx.Done():
			return nil
		case <-ticker.C:
			if time.Now().After(deadline) {
				return errors.New("等待本地服务就绪超时")
			}
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+address(port)+"/", nil)
			if err != nil {
				return err
			}
			resp, err := client.Do(req)
			if err != nil {
				continue
			}
			resp.Body.Close()
			if resp.StatusCode >= 400 {
				continue
			}
			if err = os.WriteFile(portFile, []byte(port), 0600); err != nil {
				return err
			}
			ticker.Stop()
			fmt.Fprintf(log, "[desktop] Home ready in %s\n", time.Since(started).Round(time.Millisecond))
			loaded(port)
		}
	}
}
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "Pi Web:", err)
		os.Exit(1)
	}
}
