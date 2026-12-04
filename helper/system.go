package main

// Folder chooser, "open in file manager", and registering with Firefox, for each system.

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

func pickFolder(start string) (string, error) {
	switch runtime.GOOS {
	case "windows":
		script := `Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form -Property @{TopMost = $true}
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'Choose the folder for your Thread Keeper library'
$d.ShowNewFolderButton = $true
if ($env:TK_START) { $d.SelectedPath = $env:TK_START }
if ($d.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }`
		cmd := exec.Command("powershell", "-NoProfile", "-STA", "-NonInteractive", "-Command", script)
		cmd.Env = append(os.Environ(), "TK_START="+start)
		hideWindow(cmd)
		return runPicker(cmd)
	case "darwin":
		script := `POSIX path of (choose folder with prompt "Choose the folder for your Thread Keeper library")`
		out, err := exec.Command("osascript", "-e", script).Output()
		if err != nil {
			return "", nil // cancelled
		}
		return strings.TrimRight(strings.TrimSpace(string(out)), "/"), nil
	default:
		if p, err := exec.LookPath("zenity"); err == nil {
			return runPicker(exec.Command(p, "--file-selection", "--directory", "--title=Choose the folder for your Thread Keeper library"))
		}
		if p, err := exec.LookPath("kdialog"); err == nil {
			s := start
			if s == "" {
				s = defaultFolder()
			}
			return runPicker(exec.Command(p, "--getexistingdirectory", s, "--title", "Choose the folder for your Thread Keeper library"))
		}
		return "", errors.New("no folder chooser found on this computer (install zenity, or type the folder path)")
	}
}

func runPicker(cmd *exec.Cmd) (string, error) {
	out, err := cmd.Output()
	if err != nil {
		if _, ok := err.(*exec.ExitError); ok {
			return "", nil // the person cancelled
		}
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

func openInFileManager(p string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("explorer", p)
	case "darwin":
		cmd = exec.Command("open", p)
	default:
		cmd = exec.Command("xdg-open", p)
	}
	return cmd.Start()
}

/* ---------- registering with Firefox ---------- */

type hostManifest struct {
	Name              string   `json:"name"`
	Description       string   `json:"description"`
	Path              string   `json:"path"`
	Type              string   `json:"type"`
	AllowedExtensions []string `json:"allowed_extensions"`
}

func selfPath() (string, error) {
	p, err := os.Executable()
	if err != nil {
		return "", err
	}
	if real, err := filepath.EvalSymlinks(p); err == nil {
		p = real
	}
	return filepath.Abs(p)
}

// Where Firefox looks for the helper's manifest (Windows: next to the program, found via the registry).
func manifestPath(exe string) (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	switch runtime.GOOS {
	case "windows":
		return filepath.Join(filepath.Dir(exe), hostName+".json"), nil
	case "darwin":
		return filepath.Join(home, "Library", "Application Support", "Mozilla", "NativeMessagingHosts", hostName+".json"), nil
	default:
		return filepath.Join(home, ".mozilla", "native-messaging-hosts", hostName+".json"), nil
	}
}

const regKey = `HKCU\Software\Mozilla\NativeMessagingHosts\` + hostName

func install() error {
	exe, err := selfPath()
	if err != nil {
		return err
	}
	mpath, err := manifestPath(exe)
	if err != nil {
		return err
	}
	m := hostManifest{
		Name:              hostName,
		Description:       "Thread Keeper Helper: keeps the Thread Keeper library in a folder you choose",
		Path:              exe,
		Type:              "stdio",
		AllowedExtensions: []string{addonID},
	}
	data, _ := json.MarshalIndent(m, "", "  ")
	if err := os.MkdirAll(filepath.Dir(mpath), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(mpath, data, 0o644); err != nil {
		return err
	}
	if runtime.GOOS == "windows" {
		cmd := exec.Command("reg", "add", regKey, "/ve", "/t", "REG_SZ", "/d", mpath, "/f")
		hideWindow(cmd)
		if out, err := cmd.CombinedOutput(); err != nil {
			return fmt.Errorf("could not register with Firefox: %v %s", err, out)
		}
	} else {
		os.Chmod(exe, 0o755)
	}
	fmt.Println("Thread Keeper Helper", version, "is installed for Firefox.")
	fmt.Println("Program:  ", exe)
	fmt.Println("Manifest: ", mpath)
	fmt.Println("Keep the program where it is; if you move it, run the installer again.")
	fmt.Println("Now open Thread Keeper's library in Firefox: Settings > Data folder > In any folder I choose.")
	return nil
}

func uninstall() error {
	exe, err := selfPath()
	if err != nil {
		return err
	}
	mpath, err := manifestPath(exe)
	if err != nil {
		return err
	}
	if runtime.GOOS == "windows" {
		cmd := exec.Command("reg", "delete", regKey, "/f")
		hideWindow(cmd)
		cmd.Run()
	}
	if err := os.Remove(mpath); err != nil && !os.IsNotExist(err) {
		return err
	}
	fmt.Println("Thread Keeper Helper is no longer registered with Firefox. You can delete its folder.")
	fmt.Println("Your library folder has not been touched.")
	return nil
}
