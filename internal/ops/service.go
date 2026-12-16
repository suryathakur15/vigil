package ops

import (
	"path/filepath"
	"strings"
)

// The start-at-login service has one definition per operating system: a launchd agent on macOS, a systemd user unit
// on Linux and a Task Scheduler task on Windows. The renderers below are plain text so that every one of them is
// tested on every system; Install and Uninstall, which register them, live in the service_<os>.go files.

// LaunchdLabel is the launchd job name.
const LaunchdLabel = "dev.vigil.daemon"

// SystemdUnitName is the systemd user unit's file name.
const SystemdUnitName = "vigil.service"

// TaskName is the Windows Task Scheduler task's name.
const TaskName = "Vigil"

// BackgroundArgs are the arguments a service starts the daemon with: `serve --background` writes the log to
// <dataDir>/logs/vigil.log and, on Windows, lets go of the console window.
func BackgroundArgs(dataDir, addr string) []string {
	return []string{"serve", "--background", "--home", dataDir, "--addr", addr}
}

// LogPath is where a daemon started by a service writes its log.
func LogPath(dataDir string) string { return filepath.Join(dataDir, "logs", "vigil.log") }

// Plist renders the launchd agent definition.
func Plist(binary, dataDir, addr string) string {
	esc := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>` + LaunchdLabel + `</string>
	<key>ProgramArguments</key><array><string>` + esc(binary) + `</string><string>serve</string></array>
	<key>EnvironmentVariables</key><dict>
		<key>VIGIL_HOME</key><string>` + esc(dataDir) + `</string>
		<key>VIGIL_ADDR</key><string>` + esc(addr) + `</string>
	</dict>
	<key>RunAtLoad</key><true/>
	<key>KeepAlive</key><true/>
	<key>StandardOutPath</key><string>` + esc(LogPath(dataDir)) + `</string>
	<key>StandardErrorPath</key><string>` + esc(LogPath(dataDir)) + `</string>
</dict>
</plist>
`
}

// systemdQuote quotes one word of a systemd unit line: backslashes and double quotes are escaped, and "%" (a unit
// specifier) and "$" (a variable, expanded even inside quotes) are doubled.
func systemdQuote(s string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`, "%", "%%", "$", "$$").Replace(s) + `"`
}

// SystemdUnit renders the systemd user unit.
func SystemdUnit(binary, dataDir, addr string) string {
	words := []string{systemdQuote(binary)}
	for _, a := range BackgroundArgs(dataDir, addr) {
		words = append(words, systemdQuote(a))
	}
	return `[Unit]
Description=Vigil: a local archive of your AI agent sessions
After=default.target

[Service]
ExecStart=` + strings.Join(words, " ") + `
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`
}

// WindowsArg quotes one argument the way Windows programs split their command line (CommandLineToArgvW), like
// syscall.EscapeArg, so it can be built and tested on any system.
func WindowsArg(s string) string {
	if s == "" {
		return `""`
	}
	if !strings.ContainsAny(s, " \t\"") {
		return s
	}
	var b strings.Builder
	b.WriteByte('"')
	slashes := 0
	for i := 0; i < len(s); i++ {
		switch c := s[i]; c {
		case '\\':
			slashes++
			b.WriteByte(c)
		case '"':
			b.WriteString(strings.Repeat(`\`, slashes+1)) // double the backslashes before a quote, then escape it
			b.WriteByte(c)
			slashes = 0
		default:
			slashes = 0
			b.WriteByte(c)
		}
	}
	b.WriteString(strings.Repeat(`\`, slashes)) // backslashes before the closing quote are doubled too
	b.WriteByte('"')
	return b.String()
}

// TaskXML renders the Windows Task Scheduler definition: start at this user's logon, run on battery too, never time
// out, and restart after a failure. user is "COMPUTER\name", or "" for whoever registers it.
func TaskXML(binary, dataDir, addr, user string) string {
	esc := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "'", "&apos;").Replace
	args := BackgroundArgs(dataDir, addr)
	quoted := make([]string, len(args))
	for i, a := range args {
		quoted[i] = WindowsArg(a)
	}
	userID := ""
	if user != "" {
		userID = "<UserId>" + esc(user) + "</UserId>"
	}
	return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Vigil: a local archive of your AI agent sessions</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled>` + userID + `</LogonTrigger></Triggers>
  <Principals><Principal id="Author">` + userID + `<LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author"><Exec><Command>` + esc(binary) + `</Command><Arguments>` + esc(strings.Join(quoted, " ")) + `</Arguments></Exec></Actions>
</Task>
`
}
