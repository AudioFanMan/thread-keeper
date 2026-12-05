package main

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// talk sends messages through the real message loop and returns the replies.
func talk(t *testing.T, msgs ...map[string]any) []map[string]any {
	t.Helper()
	var in bytes.Buffer
	for _, m := range msgs {
		data, _ := json.Marshal(m)
		binary.Write(&in, binary.LittleEndian, uint32(len(data)))
		in.Write(data)
	}
	var out bytes.Buffer
	serve(&in, &out)
	var replies []map[string]any
	for out.Len() > 0 {
		var n uint32
		binary.Read(&out, binary.LittleEndian, &n)
		buf := make([]byte, n)
		out.Read(buf)
		var r map[string]any
		if err := json.Unmarshal(buf, &r); err != nil {
			t.Fatal(err)
		}
		replies = append(replies, r)
	}
	if len(replies) != len(msgs) {
		t.Fatalf("got %d replies for %d messages", len(replies), len(msgs))
	}
	return replies
}

func TestWriteReadList(t *testing.T) {
	root := t.TempDir()
	big := bytes.Repeat([]byte("0123456789"), 150_000) // 1.5 MB: read back in pieces
	r := talk(t,
		map[string]any{"id": 1, "cmd": "hello"},
		map[string]any{"id": 2, "cmd": "write", "root": root, "path": "threads/a/pages/page-0001.html", "text": "<p>hi ✓</p>"},
		map[string]any{"id": 3, "cmd": "write", "root": root, "path": "threads/a/files/x.bin", "base64": base64.StdEncoding.EncodeToString(big)},
		map[string]any{"id": 4, "cmd": "list", "root": root, "path": "threads/a"},
		map[string]any{"id": 5, "cmd": "read", "root": root, "path": "threads/a/pages/page-0001.html"},
		map[string]any{"id": 6, "cmd": "stat", "root": root, "path": "threads/a/files/x.bin"},
		map[string]any{"id": 7, "cmd": "stat", "root": root, "path": "nope.txt"},
	)
	if r[0]["ok"] != true || r[0]["version"] != version {
		t.Fatalf("hello: %v", r[0])
	}
	for i := 1; i <= 2; i++ {
		if r[i]["ok"] != true {
			t.Fatalf("write %d: %v", i, r[i])
		}
	}
	if got, _ := os.ReadFile(filepath.Join(root, "threads", "a", "pages", "page-0001.html")); string(got) != "<p>hi ✓</p>" {
		t.Fatalf("text file: %q", got)
	}
	names := []string{}
	for _, e := range r[3]["entries"].([]any) {
		names = append(names, e.(map[string]any)["name"].(string))
	}
	if strings.Join(names, ",") != "files,pages" {
		t.Fatalf("list: %v", names)
	}
	text, _ := base64.StdEncoding.DecodeString(r[4]["base64"].(string))
	if string(text) != "<p>hi ✓</p>" || r[4]["eof"] != true {
		t.Fatalf("read: %v", r[4])
	}
	if r[5]["exists"] != true || r[5]["size"].(float64) != float64(len(big)) || r[6]["exists"] != false {
		t.Fatalf("stat: %v %v", r[5], r[6])
	}

	// Read the big file back in pieces, as the add-on does
	var got []byte
	for off := 0; ; {
		rr := talk(t, map[string]any{"id": 9, "cmd": "read", "root": root, "path": "threads/a/files/x.bin", "offset": off, "length": 600 * 1024})[0]
		chunk, _ := base64.StdEncoding.DecodeString(rr["base64"].(string))
		if len(chunk) > maxRead {
			t.Fatalf("piece too big: %d", len(chunk))
		}
		got = append(got, chunk...)
		off += len(chunk)
		if rr["eof"] == true {
			break
		}
	}
	if !bytes.Equal(got, big) {
		t.Fatalf("big file differs: %d vs %d bytes", len(got), len(big))
	}

	// Overwriting replaces the file, and leaves no temporary files behind
	talk(t, map[string]any{"id": 10, "cmd": "write", "root": root, "path": "threads/a/pages/page-0001.html", "text": "new"})
	if got, _ := os.ReadFile(filepath.Join(root, "threads", "a", "pages", "page-0001.html")); string(got) != "new" {
		t.Fatalf("overwrite: %q", got)
	}
	leftovers, _ := filepath.Glob(filepath.Join(root, "threads", "a", "pages", ".tk-*"))
	if len(leftovers) != 0 {
		t.Fatalf("temporary files left: %v", leftovers)
	}
}

func TestStaysInsideFolder(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	os.Symlink(outside, filepath.Join(root, "link"))
	bad := []string{
		"../escape.txt",
		"a/../../escape.txt",
		"/etc/passwd",
		"link/escape.txt",
		"",
	}
	if runtime.GOOS == "windows" {
		bad = append(bad, `C:\Windows\escape.txt`, `..\escape.txt`)
	}
	for _, p := range bad {
		r := talk(t, map[string]any{"id": 1, "cmd": "write", "root": root, "path": p, "text": "x"})[0]
		if r["ok"] != false {
			t.Errorf("write %q was allowed", p)
		}
	}
	for _, p := range []string{"../", "/etc/passwd"} {
		r := talk(t, map[string]any{"id": 1, "cmd": "read", "root": root, "path": p})[0]
		if r["ok"] != false {
			t.Errorf("read %q was allowed", p)
		}
	}
	if entries, _ := os.ReadDir(outside); len(entries) != 0 {
		t.Fatalf("something was written outside the folder: %v", entries)
	}
	for _, root := range []string{"", "relative/path", "/"} {
		r := talk(t, map[string]any{"id": 1, "cmd": "write", "root": root, "path": "a.txt", "text": "x"})[0]
		if r["ok"] != false {
			t.Errorf("root %q was allowed", root)
		}
	}
}

func TestBadMessages(t *testing.T) {
	var in bytes.Buffer
	data := []byte("not json")
	binary.Write(&in, binary.LittleEndian, uint32(len(data)))
	in.Write(data)
	var out bytes.Buffer
	serve(&in, &out)
	if !strings.Contains(out.String(), `"ok":false`) {
		t.Fatalf("bad JSON should get an error reply: %q", out.String())
	}
	r := talk(t, map[string]any{"id": 1, "cmd": "format-disk"})[0]
	if r["ok"] != false {
		t.Fatal("unknown command was accepted")
	}
}

func TestInstall(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("writes to the registry")
	}
	home := t.TempDir()
	t.Setenv("HOME", home)
	if err := install(); err != nil {
		t.Fatal(err)
	}
	exe, _ := selfPath()
	mpath, _ := manifestPath(exe)
	if !strings.HasPrefix(mpath, home) {
		t.Fatalf("manifest outside home: %s", mpath)
	}
	var m hostManifest
	data, err := os.ReadFile(mpath)
	if err != nil {
		t.Fatal(err)
	}
	json.Unmarshal(data, &m)
	if m.Name != hostName || m.Type != "stdio" || m.Path != exe || len(m.AllowedExtensions) != 2 || m.AllowedExtensions[0] != "thread-keeper@audiofanman" {
		t.Fatalf("manifest: %+v", m)
	}
	if err := uninstall(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(mpath); !os.IsNotExist(err) {
		t.Fatal("manifest still there after uninstall")
	}
}
