// PiS is a desktop coding agent built on mygo with pi as the engine.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/updater"

	"pis/internal/agent"
	"pis/internal/agents"
	"pis/internal/app"
	"pis/internal/auth"
	"pis/internal/bridge"
	"pis/internal/collab"
	"pis/internal/files"
	"pis/internal/forge"
	"pis/internal/gitx"
	"pis/internal/mcp"
	"pis/internal/memory"
	"pis/internal/piconf"
	"pis/internal/sandbox"
	"pis/internal/security"
	"pis/internal/settings"
	"pis/internal/vibe"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "--self-check" {
		if err := runSelfCheck(); err != nil {
			fmt.Fprintln(os.Stderr, "self-check failed:", err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) > 2 && os.Args[1] == "--self-check-update" {
		if err := runSelfCheckUpdate(os.Args[2]); err != nil {
			fmt.Fprintln(os.Stderr, "update self-check failed:", err)
			os.Exit(1)
		}
		return
	}
	mygo.App.SetName("PiS")

	dataDir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		log.Printf("pis: user data directory: %v", err)
		dataDir = filepath.Join(os.TempDir(), "pis")
	}
	closeLog := setupLog(dataDir)
	defer closeLog()
	store, err := settings.Open(dataDir)
	if err != nil {
		// A corrupt settings file must not prevent the app from opening.
		log.Printf("pis: %v (using defaults)", err)
	}
	cfg := store.Snapshot()
	if err := app.ApplyProfileDir(dataDir, cfg.Profile); err != nil {
		log.Printf("pis: profile: %v", err)
	}
	// The updater plugin fixes its interval when it starts, so a changed
	// interval applies at the next launch.
	mygo.Use(updater.New(updater.Options{Interval: time.Duration(cfg.CheckInterval) * time.Minute}))

	app.ApplyTheme(cfg.Theme)
	app.ApplyLanguage(cfg.Language)
	var agentRuns *agents.Service
	var collabSvc *collab.Service
	var vibeSvc *vibe.Service
	var svc *app.Service
	mgr := agent.NewManager(func(ev agent.Event) {
		if agentRuns != nil {
			agentRuns.Observe(ev)
		}
		if collabSvc != nil {
			collabSvc.Observe(ev)
		}
		if vibeSvc != nil {
			vibeSvc.Observe(ev)
		}
		if svc != nil && changesUpdateGate(ev) {
			app.BroadcastUpdateStatus(svc)
		}
		AgentEvent.Broadcast(ev)
	})
	if bridgePath, err := bridge.Ensure(dataDir); err == nil {
		mgr.SetBridgePath(bridgePath)
	} else {
		log.Printf("pis: bridge extension: %v", err)
	}
	// Plan drafts live beside the app data, never in the project.
	mgr.SetPlanDir(filepath.Join(dataDir, "plans"))
	mgr.SetPermissionRules(store.Snapshot().Permissions.Rules)
	mgr.SetGrantsPath(filepath.Join(dataDir, "permission-grants.jsonl"))
	guardPolicy := app.EffectiveGuardPolicy(store.Snapshot(), app.DetectedGuards(store.Snapshot()))
	if mygo.IsDev() {
		if override := os.Getenv("PIS_GUARD_OVERRIDE"); override != "" {
			guardPolicy = override
		}
	}
	mgr.SetGuardPolicy(guardPolicy)
	mgr.SetSandbox(store.Snapshot().Sandbox)
	sandbox.Sweep()
	svc = app.New(store, dataDir, mgr)
	mgr.SetUsagePath(filepath.Join(dataDir, "usage.jsonl"))
	svc.SyncAgentSettings()
	workspaceTrusted := func(path string) bool {
		info, err := svc.WorkspaceTrust(path)
		return err == nil && info.Effective
	}
	collabSvc = collab.New(dataDir)
	vibeSvc = vibe.New(mgr)
	vibeSvc.SetTrusted(workspaceTrusted)
	securitySvc := security.New(dataDir)
	memoryStore := memory.Open(filepath.Join(dataDir, "memory.jsonl"))
	agentStore := agents.OpenStore(filepath.Join(dataDir, "agents.json"))
	agentRuns = agents.New(mgr, agentStore)
	agentRuns.SetTrusted(workspaceTrusted)
	agentRuns.SetWebSearch(func() bool { return agent.WebSearchEnabled(mgr) })
	agentServer := &http.Server{
		Handler: agentRuns.Handler(func(token string) (string, string, bool) {
			return agent.SessionByAgentsToken(mgr, token)
		}),
		ReadHeaderTimeout: 5 * time.Second,
	}
	if ln, err := net.Listen("tcp", "127.0.0.1:0"); err == nil {
		mgr.SetAgentsBridge("http://" + ln.Addr().String())
		go func() {
			if err := agentServer.Serve(ln); err != nil && err != http.ErrServerClosed {
				log.Printf("pis: agent endpoint: %v", err)
			}
		}()
	} else {
		log.Printf("pis: agent endpoint: %v", err)
	}
	localTools := app.NewLocalTools(
		func(token string) (string, string, bool) { return agent.SessionByToolsToken(mgr, token) },
		func() bool { return agent.WebSearchEnabled(mgr) },
	)
	toolsServer := &http.Server{Handler: localTools.Handler(), ReadHeaderTimeout: 5 * time.Second}
	if ln, err := net.Listen("tcp", "127.0.0.1:0"); err == nil {
		agent.SetToolsBridge(mgr, "http://"+ln.Addr().String())
		go func() {
			if err := toolsServer.Serve(ln); err != nil && err != http.ErrServerClosed {
				log.Printf("pis: local tools endpoint: %v", err)
			}
		}()
	} else {
		log.Printf("pis: local tools endpoint: %v", err)
	}
	// A background download reports through the same top-bar button.
	updater.OnInstalled(func() { app.MarkUpdateInstalled(svc) })
	updater.OnChange(func() { app.BroadcastUpdateStatus(svc) })
	if mygo.IsDev() {
		if open := os.Getenv("PIS_OPEN"); open != "" {
			if _, err := svc.OpenProject(open); err != nil {
				log.Printf("pis: open project: %v", err)
			}
		}
	}
	mygo.BindAs("Desktop", svc)
	sessionsSvc := app.NewSessions(mgr, workspaceTrusted, func(path string) bool {
		abs, err := filepath.Abs(path)
		if err != nil {
			return false
		}
		cfg := store.Snapshot()
		if cfg.LastWorkspace != "" {
			if last, err := filepath.Abs(cfg.LastWorkspace); err == nil && last == abs {
				return true
			}
		}
		for _, recent := range cfg.Recents {
			if known, err := filepath.Abs(recent.Path); err == nil && known == abs {
				return true
			}
		}
		return false
	}, dataDir)
	app.StartScheduler(sessionsSvc)
	mygo.BindAs("Agent", app.NewAgentAPI(mgr, svc, sessionsSvc))
	mygo.BindAs("Sessions", sessionsSvc)
	mygo.BindAs("Files", files.New())
	mygo.BindAs("Git", gitx.New())
	mygo.BindAs("Forge", forge.New())
	mygo.BindAs("Memory", memoryStore)
	mygo.BindAs("Agents", app.NewAgentsAPI(agentRuns))
	mcpSvc := mcp.New(mgr.Executable, func(ctx context.Context, sessionID string) error {
		_, err := mgr.Prompt(ctx, agent.PromptRequest{SessionID: sessionID, Message: "/reload"})
		return err
	}, workspaceTrusted)
	mygo.BindAs("MCP", mcpSvc)
	mygo.BindAs("PiConfig", piconf.New(store))
	mygo.BindAs("Vibe", app.NewVibeAPI(vibeSvc))
	mygo.BindAs("Collab", app.NewCollabAPI(collabSvc))
	mygo.BindAs("Security", app.NewSecurityAPI(securitySvc, svc))
	authMgr := auth.New(mgr.Executable, func(o auth.Output) { AuthOutput.Broadcast(o) }, func(e auth.Exit) { AuthExit.Broadcast(e) })
	mygo.BindAs("Auth", authMgr)

	mygo.App.WhenReady(func() {
		app.SetMenuRefresh(func() {
			snap := store.Snapshot()
			mygo.App.SetMenu(buildMenu(snap.Keybindings, app.ActiveLocale(), svc.CheckUpdates))
		})
		snap := store.Snapshot()
		mygo.App.SetMenu(buildMenu(snap.Keybindings, app.ActiveLocale(), svc.CheckUpdates))
		openWindow()
	})
	mygo.App.OnWindowAllClosed(func() {
		mygo.App.Quit()
	})
	mygo.App.OnActivate(func(hasVisibleWindows bool) {
		if !hasVisibleWindows {
			openWindow()
		}
	})
	var quitting atomic.Bool
	var quitPrompting atomic.Bool
	mygo.App.OnBeforeQuit(func(e *mygo.QuitEvent) {
		if quitting.Load() || e.SessionEnding {
			return
		}
		n := mgr.RunningCount()
		if n == 0 {
			return
		}
		e.PreventDefault()
		if !quitPrompting.CompareAndSwap(false, true) {
			return
		}
		go func() {
			defer quitPrompting.Store(false)
			result, err := mygo.Dialog.Message(quitPromptOptions(n, app.ActiveLocale()))
			if err != nil || result.Button != 1 {
				return
			}
			quitting.Store(true)
			mygo.App.Quit()
		}()
	})
	mygo.App.OnWillQuit(func(*mygo.QuitEvent) {
		authMgr.Shutdown()
		app.ShutdownSessions(sessionsSvc)
		collabSvc.Shutdown()
		vibeSvc.Shutdown()
		_ = agentServer.Close()
		_ = toolsServer.Close()
		mgr.Shutdown()
	})
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}

// AgentEvent carries pi session events, coalesced deltas, and status changes.
var AgentEvent = mygo.NewEvent[agent.Event]("agentEvent")

// AuthOutput and AuthExit carry the in-app login terminal.
var (
	AuthOutput = mygo.NewEvent[auth.Output]("authOutput")
	AuthExit   = mygo.NewEvent[auth.Exit]("authExit")
)

func openWindow() {
	pageURL := "/"
	if mygo.IsDev() {
		if session := os.Getenv("PIS_OPEN_SESSION"); session != "" {
			pageURL = "/?session=" + url.QueryEscape(session)
		}
		if prompt := os.Getenv("PIS_DEV_PROMPT"); prompt != "" {
			sep := "?"
			if strings.Contains(pageURL, "?") {
				sep = "&"
			}
			pageURL += sep + "prompt=" + url.QueryEscape(prompt)
		}
	}
	win := mygo.NewWindow(mygo.WindowOptions{
		Title:                "PiS",
		URL:                  pageURL,
		Width:                1320,
		Height:               860,
		MinWidth:             960,
		MinHeight:            620,
		TitleBarStyle:        mygo.TitleBarHiddenInset,
		TrafficLightPosition: &mygo.Point{X: 16, Y: 19},
		BackgroundColor:      "light-dark(#f7f6f3, #141413)",
		StateKey:             "main",
		Hidden:               true,
		Page:                 mygo.PageOptions{DevTools: mygo.DevToolsAuto},
	})
	win.OnReadyToShow(win.Show)
}

func changesUpdateGate(ev agent.Event) bool {
	if ev.Kind == "status" {
		return ev.Status == "exited"
	}
	if ev.Kind != "event" {
		return false
	}
	var head struct {
		Type string `json:"type"`
	}
	if json.Unmarshal(ev.Raw, &head) != nil {
		return false
	}
	switch head.Type {
	case "agent_start", "agent_settled", "compaction_start", "compaction_end":
		return true
	}
	return false
}

// quitPromptOptions builds the localized confirmation dialog shown when the
// user quits while one or more sessions are running.
func quitPromptOptions(n int, locale string) mygo.MessageOptions {
	if locale == "zh" {
		return mygo.MessageOptions{
			Type:               mygo.MessageWarning,
			Title:              "会话正在运行",
			Message:            fmt.Sprintf("有 %d 个会话仍在运行。是否退出并停止运行？", n),
			Detail:             "PiS 会停止 pi 进程。会话文件会保留在磁盘上，之后可以恢复。",
			Buttons:            []string{"取消", "退出并停止"},
			DefaultButton:      0,
			CancelButton:       0,
			DestructiveButtons: []int{1},
		}
	}
	msg := fmt.Sprintf("%d sessions are still working. Quit and stop the runs?", n)
	if n == 1 {
		msg = "1 session is still working. Quit and stop the run?"
	}
	return mygo.MessageOptions{
		Type:               mygo.MessageWarning,
		Title:              "Sessions are running",
		Message:            msg,
		Detail:             "PiS will stop the pi processes. Session files stay on disk and can be resumed.",
		Buttons:            []string{"Cancel", "Quit and Stop"},
		DefaultButton:      0,
		CancelButton:       0,
		DestructiveButtons: []int{1},
	}
}

// menuAccel returns the native accelerator for a bound action, or the fallback
// when the user kept the default shortcut.
func menuAccel(bindings map[string]string, action, fallback string) string {
	raw := strings.TrimSpace(bindings[action])
	if raw == "" {
		return fallback
	}
	parts := strings.Split(raw, "+")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		switch strings.ToLower(strings.TrimSpace(part)) {
		case "mod":
			out = append(out, "CmdOrCtrl")
		case "meta", "cmd", "command":
			out = append(out, "Cmd")
		case "ctrl", "control":
			out = append(out, "Ctrl")
		case "alt", "option":
			out = append(out, "Alt")
		case "shift":
			out = append(out, "Shift")
		default:
			token := strings.TrimSpace(part)
			if len(token) == 1 {
				token = strings.ToUpper(token)
			}
			out = append(out, token)
		}
	}
	if len(out) == 0 {
		return fallback
	}
	return strings.Join(out, "+")
}

func buildMenu(bindings map[string]string, locale string, checkUpdates func() error) *mygo.Menu {
	emit := func(command string) func(*mygo.MenuItem, *mygo.Window) {
		return func(_ *mygo.MenuItem, win *mygo.Window) {
			msg := app.MenuCommand{Command: command}
			if win == nil {
				_ = app.MenuCommandEvent.Broadcast(msg)
				return
			}
			_ = app.MenuCommandEvent.Emit(win, msg)
		}
	}
	l := func(en, zh string) string {
		if locale == "zh" {
			return zh
		}
		return en
	}
	return mygo.NewMenu([]*mygo.MenuItem{
		{Role: mygo.RoleAppMenu},
		{Label: l("File", "文件"), Submenu: []*mygo.MenuItem{
			{Label: l("New Chat", "新对话"), Accelerator: menuAccel(bindings, "newChat", "CmdOrCtrl+N"), Click: emit("newChat")},
			{Label: l("Open Project…", "打开项目…"), Accelerator: menuAccel(bindings, "openProject", "CmdOrCtrl+O"), Click: emit("openProject")},
			mygo.Separator(),
			{Label: l("Close Session", "关闭会话"), Accelerator: "CmdOrCtrl+W", Click: emit("closeSession")},
			mygo.Separator(),
			{Label: l("Settings…", "设置…"), Accelerator: menuAccel(bindings, "settings", "CmdOrCtrl+,"), Click: emit("settings")},
			mygo.Separator(),
			{Role: mygo.RoleQuit},
		}},
		{Role: mygo.RoleEditMenu},
		{Label: l("View", "视图"), Submenu: []*mygo.MenuItem{
			{Label: l("Command Palette…", "命令面板…"), Accelerator: menuAccel(bindings, "commandPalette", "CmdOrCtrl+K"), Click: emit("commandPalette")},
			mygo.Separator(),
			{Label: l("Toggle Sidebar", "显示/隐藏侧边栏"), Accelerator: menuAccel(bindings, "toggleSidebar", "CmdOrCtrl+B"), Click: emit("toggleSidebar")},
			{Label: l("Toggle Changes", "显示/隐藏更改面板"), Accelerator: menuAccel(bindings, "toggleRight", "CmdOrCtrl+Shift+G"), Click: emit("toggleChanges")},
			mygo.Separator(),
			{Role: mygo.RoleReload},
			{Role: mygo.RoleToggleDevTools},
			mygo.Separator(),
			{Role: mygo.RoleResetZoom},
			{Role: mygo.RoleZoomIn},
			{Role: mygo.RoleZoomOut},
			mygo.Separator(),
			{Role: mygo.RoleToggleFullScreen},
		}},
		{Label: l("Session", "会话"), Submenu: []*mygo.MenuItem{
			{Label: l("Stop Run", "停止运行"), Click: emit("stop")},
			{Label: l("Compact Context…", "压缩上下文…"), Accelerator: menuAccel(bindings, "compact", "CmdOrCtrl+Shift+C"), Click: emit("compact")},
			{Label: l("Session Tree…", "会话树…"), Accelerator: menuAccel(bindings, "sessionTree", "CmdOrCtrl+Shift+T"), Click: emit("sessionTree")},
			{Label: l("Model & Thinking…", "模型与思考…"), Accelerator: menuAccel(bindings, "modelPicker", "CmdOrCtrl+Shift+M"), Click: emit("modelPicker")},
			mygo.Separator(),
			{Label: l("Rename Session…", "重命名会话…"), Click: emit("renameSession")},
			{Label: l("Export as HTML…", "导出为 HTML…"), Click: emit("exportHtml")},
			{Label: l("Reveal Session File", "显示会话文件"), Click: emit("revealSession")},
		}},
		{Role: mygo.RoleWindowMenu},
		{Label: l("Help", "帮助"), Submenu: []*mygo.MenuItem{
			{Label: l("Check for Updates…", "检查更新…"), Click: func(*mygo.MenuItem, *mygo.Window) {
				if err := checkUpdates(); err != nil {
					_, _ = mygo.Dialog.Message(mygo.MessageOptions{
						Type:    mygo.MessageWarning,
						Title:   l("Updates", "更新"),
						Message: l("A chat is running. Stop it before you update.", "对话正在运行，请先停止再更新。"),
					})
				}
			}},
			mygo.Separator(),
			{Label: l("Pi Documentation", "pi 文档"), Click: func(*mygo.MenuItem, *mygo.Window) {
				_ = mygo.Shell.OpenExternal("https://pi.dev/docs/latest")
			}},
			{Label: l("Mygo Documentation", "mygo 文档"), Click: func(*mygo.MenuItem, *mygo.Window) {
				_ = mygo.Shell.OpenExternal("https://mygo.run/docs")
			}},
		}},
	})
}

func setupLog(dataDir string) func() {
	dir := filepath.Join(dataDir, "logs")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return func() {}
	}
	path := filepath.Join(dir, "pis.log")
	flags := os.O_CREATE | os.O_WRONLY | os.O_APPEND
	if info, err := os.Stat(path); err == nil && info.Size() > 2<<20 {
		flags = os.O_CREATE | os.O_WRONLY | os.O_TRUNC
	}
	f, err := os.OpenFile(path, flags, 0o600)
	if err != nil {
		return func() {}
	}
	log.SetOutput(io.MultiWriter(os.Stderr, f))
	return func() { _ = f.Close() }
}
