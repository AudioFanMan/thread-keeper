// Thread Keeper Helper: lets the Thread Keeper Firefox add-on keep its library in a folder you
// choose. Firefox starts this program and exchanges messages with it over stdin/stdout
// ("native messaging"). It only reads and writes inside the folder the add-on names, and it
// refuses any path that would lead outside that folder.
//
// Install:   thread-keeper-helper --install     (registers it with Firefox for this user)
// Uninstall: thread-keeper-helper --uninstall
package main

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

const (
	version   = "1.1.0"
	hostName  = "thread_keeper_helper"
	maxRead   = 700 * 1024        // Firefox accepts at most 1 MB per message from a program
	maxInput  = 256 * 1024 * 1024 // refuse absurd messages
	defFolder = "ThreadKeeper"
)

// The add-ons allowed to use the helper: the signed add-on, and test versions from before it had its own ID.
var addonIDs = []string{"thread-keeper@audiofanman", "thread-keeper@local"}

type request struct {
	ID     int64   `json:"id"`
	Cmd    string  `json:"cmd"`
	Root   string  `json:"root"`
	Path   string  `json:"path"`
	Text   *string `json:"text"`
	Base64 *string `json:"base64"`
	Offset int64   `json:"offset"`
	Length int64   `json:"length"`
	Start  string  `json:"start"`
}

type entry struct {
	Name string `json:"name"`
	Dir  bool   `json:"dir"`
	Size int64  `json:"size"`
}

type response map[string]any

func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "--install":
			exit(install())
		case "--uninstall":
			exit(uninstall())
		case "--version":
			fmt.Println("Thread Keeper Helper", version)
			return
		}
		// Firefox passes the manifest path and the add-on ID as arguments: carry on serving.
	}
	serve(os.Stdin, os.Stdout)
}

func exit(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, "Error:", err)
		os.Exit(1)
	}
}

/* ---------- message loop ---------- */

func serve(in io.Reader, out io.Writer) {
	for {
		var n uint32
		if err := binary.Read(in, binary.LittleEndian, &n); err != nil {
			return // Firefox closed the connection
		}
		if n > maxInput {
			return
		}
		buf := make([]byte, n)
		if _, err := io.ReadFull(in, buf); err != nil {
			return
		}
		var req request
		var resp response
		if err := json.Unmarshal(buf, &req); err != nil {
			resp = response{"ok": false, "error": "bad message"}
		} else {
			resp = handle(req)
		}
		resp["id"] = req.ID
		data, _ := json.Marshal(resp)
		binary.Write(out, binary.LittleEndian, uint32(len(data)))
		out.Write(data)
	}
}

func fail(err error) response { return response{"ok": false, "error": err.Error()} }

func handle(r request) response {
	switch r.Cmd {
	case "hello":
		return response{"ok": true, "version": version, "os": runtime.GOOS, "defaultFolder": defaultFolder()}
	case "pickFolder":
		p, err := pickFolder(r.Start)
		if err != nil {
			return fail(err)
		}
		return response{"ok": true, "path": p, "cancelled": p == ""}
	case "openFolder":
		p, err := resolve(r.Root, r.Path, true)
		if err != nil {
			return fail(err)
		}
		if err := os.MkdirAll(p, 0o755); err != nil {
			return fail(err)
		}
		return result(openInFileManager(p))
	case "write":
		return result(write(r))
	case "read":
		return read(r)
	case "list":
		return list(r)
	case "stat":
		p, err := resolve(r.Root, r.Path, false)
		if err != nil {
			return fail(err)
		}
		st, err := os.Stat(p)
		if err != nil {
			return response{"ok": true, "exists": false}
		}
		return response{"ok": true, "exists": true, "dir": st.IsDir(), "size": st.Size()}
	}
	return fail(fmt.Errorf("unknown command %q", r.Cmd))
}

func result(err error) response {
	if err != nil {
		return fail(err)
	}
	return response{"ok": true}
}

/* ---------- keeping inside the chosen folder ---------- */

// resolve joins a relative path onto the chosen folder and refuses anything that leaves it.
func resolve(root, rel string, allowRoot bool) (string, error) {
	root = strings.TrimSpace(root)
	if root == "" {
		return "", errors.New("no folder chosen")
	}
	if strings.HasPrefix(root, "~") {
		if home, err := os.UserHomeDir(); err == nil {
			root = filepath.Join(home, strings.TrimPrefix(root, "~"))
		}
	}
	if !filepath.IsAbs(root) {
		return "", errors.New("the folder must be a full path")
	}
	root = filepath.Clean(root)
	if isFilesystemRoot(root) {
		return "", errors.New("choose a folder, not the top of a drive")
	}
	rel = filepath.FromSlash(strings.TrimSpace(rel))
	if rel == "" || rel == "." {
		if allowRoot {
			return root, nil
		}
		return "", errors.New("no file name")
	}
	if filepath.IsAbs(rel) || filepath.VolumeName(rel) != "" {
		return "", errors.New("paths must be inside the chosen folder")
	}
	full := filepath.Join(root, rel)
	back, err := filepath.Rel(root, full)
	if err != nil || back == ".." || strings.HasPrefix(back, ".."+string(filepath.Separator)) {
		return "", errors.New("paths must be inside the chosen folder")
	}
	// A link inside the folder must not lead outside it either.
	if real, err := filepath.EvalSymlinks(filepath.Dir(full)); err == nil {
		if realRoot, err := filepath.EvalSymlinks(root); err == nil {
			if b, err := filepath.Rel(realRoot, real); err != nil || b == ".." || strings.HasPrefix(b, ".."+string(filepath.Separator)) {
				return "", errors.New("paths must be inside the chosen folder")
			}
		}
	}
	return full, nil
}

func isFilesystemRoot(p string) bool {
	return filepath.Dir(p) == p
}

/* ---------- files ---------- */

func write(r request) error {
	p, err := resolve(r.Root, r.Path, false)
	if err != nil {
		return err
	}
	var data []byte
	switch {
	case r.Text != nil:
		data = []byte(*r.Text)
	case r.Base64 != nil:
		data, err = base64.StdEncoding.DecodeString(*r.Base64)
		if err != nil {
			return errors.New("bad file data")
		}
	default:
		return errors.New("nothing to write")
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	// Write to a temporary file, then swap it in, so a crash never leaves half a file.
	tmp, err := os.CreateTemp(filepath.Dir(p), ".tk-*.tmp")
	if err != nil {
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(tmp.Name())
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	if err := os.Rename(tmp.Name(), p); err != nil {
		// Windows can't rename over a file another program has open; try once more after removing it.
		os.Remove(p)
		if err2 := os.Rename(tmp.Name(), p); err2 != nil {
			os.Remove(tmp.Name())
			return err
		}
	}
	return nil
}

func read(r request) response {
	p, err := resolve(r.Root, r.Path, false)
	if err != nil {
		return fail(err)
	}
	f, err := os.Open(p)
	if err != nil {
		return fail(errors.New("file not found"))
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		return fail(errors.New("not a file"))
	}
	length := r.Length
	if length <= 0 || length > maxRead {
		length = maxRead
	}
	if r.Offset < 0 {
		r.Offset = 0
	}
	buf := make([]byte, length)
	n, err := f.ReadAt(buf, r.Offset)
	if err != nil && err != io.EOF {
		return fail(err)
	}
	return response{
		"ok":     true,
		"base64": base64.StdEncoding.EncodeToString(buf[:n]),
		"size":   st.Size(),
		"eof":    r.Offset+int64(n) >= st.Size(),
	}
}

func list(r request) response {
	p, err := resolve(r.Root, r.Path, true)
	if err != nil {
		return fail(err)
	}
	items, err := os.ReadDir(p)
	if err != nil {
		return fail(errors.New("folder not found"))
	}
	out := []entry{}
	for _, it := range items {
		if strings.HasPrefix(it.Name(), ".tk-") {
			continue
		}
		e := entry{Name: it.Name(), Dir: it.IsDir()}
		if info, err := it.Info(); err == nil && !it.IsDir() {
			e.Size = info.Size()
		}
		out = append(out, e)
	}
	return response{"ok": true, "entries": out}
}

func defaultFolder() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(home, "Documents", defFolder)
}
