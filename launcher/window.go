package main

import (
	"context"
	"embed"
	"encoding/json"
	"os"
	"os/signal"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	ui "github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed index.html
var splash embed.FS

func desktop(root string) error {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(signals)
	win := &windows.Options{WebviewUserDataPath: filepath.Join(root, ".data", "webview2")}
	fixed := filepath.Join(root, "runtime", "webview2")
	if _, err := os.Stat(filepath.Join(fixed, "msedgewebview2.exe")); err == nil {
		win.WebviewBrowserPath = fixed
	}

	// Start Node immediately. Only navigation needs to wait for the WebView.
	var once sync.Once
	windowReady := make(chan context.Context, 1)
	ports := make(chan string, 1)
	finished := make(chan struct{})
	errors := make(chan error, 1)
	go func() {
		defer close(finished)
		if err := serve(ctx, root, func(port string) { ports <- port }); err != nil {
			errors <- err
		}
	}()
	go func() {
		var window context.Context
		select {
		case window = <-windowReady:
		case <-ctx.Done():
			return
		}
		ticker := time.NewTicker(150 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case port := <-ports:
				if ctx.Err() == nil {
					ui.WindowExecJS(window, `location.replace("http://`+address(port)+`/")`)
				}
			case err := <-errors:
				if ctx.Err() != nil {
					return
				}
				message, _ := json.Marshal(err.Error())
				ui.WindowExecJS(window, `if(window.showFailure){window.showFailure(`+string(message)+`)}else{document.body.textContent=`+string(message)+`}`)
			case <-signals:
				ui.Quit(window)
				return
			case <-ticker.C:
				if _, err := os.Stat(stopFile); err == nil {
					ui.Quit(window)
					return
				}
				if os.Remove(focusFile) == nil {
					ui.WindowUnminimise(window)
					ui.WindowShow(window)
				}
			}
		}
	}()
	err := wails.Run(&options.App{
		Title: "Pi Web", Width: 1440, Height: 900, MinWidth: 720, MinHeight: 480,
		Windows: win, EnableDefaultContextMenu: true,
		AssetServer:   &assetserver.Options{Assets: splash},
		OnBeforeClose: func(context.Context) bool { cancel(); return false },
		OnDomReady:    func(window context.Context) { once.Do(func() { windowReady <- window }) },
	})
	cancel()
	<-finished
	return err
}
