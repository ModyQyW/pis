package files

import (
	"archive/tar"
	"archive/zip"
	"bufio"
	"bytes"
	"compress/bzip2"
	"compress/gzip"
	"context"
	"encoding/base64"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	mediaLimit             = 25 << 20
	maxArchiveEntriesScan  = 4096
	maxArchiveDecompressed = 64 << 20
)

var publicHTTPClient = &http.Client{Timeout: 15 * time.Second, Transport: safeTransport()}

var mimeTypes = map[string]string{
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
	".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp",
	".svg": "image/svg+xml", ".ico": "image/x-icon",
	".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".m4v": "video/mp4",
	".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".flac": "audio/flac",
}

// Preview returns a read-only view suited to the file type. For archives,
// "archive.zip!member" reads one member as text.
func (s *Service) Preview(workspace, rel string, maxBytes int) (FileView, error) {
	if maxBytes <= 0 || maxBytes > 2<<20 {
		maxBytes = 512 << 10
	}
	archiveRel, member, hasMember := rel, "", false
	if i := strings.Index(rel, "!"); i > 0 {
		archiveRel, member, hasMember = rel[:i], rel[i+1:], true
	}
	root, clean, full, _, err := resolveFile(workspace, rel)
	if err == nil {
		// An exact file name wins over the archive-member syntax.
		hasMember = false
	} else if hasMember {
		root, clean, full, _, err = resolveFile(workspace, archiveRel)
		if err != nil {
			return FileView{}, err
		}
	} else {
		return FileView{}, err
	}
	lower := strings.ToLower(clean)
	ext := strings.ToLower(filepath.Ext(clean))
	if strings.HasSuffix(lower, ".tar.gz") {
		ext = ".tar.gz"
	} else if strings.HasSuffix(lower, ".tar.bz2") {
		ext = ".tar.bz2"
	}
	if hasMember {
		return previewMember(root, clean, full, member, maxBytes)
	}
	if mime, ok := mimeTypes[ext]; ok {
		return previewMedia(root, clean, full, ext, mime)
	}
	switch ext {
	case ".ipynb":
		return previewNotebook(root, clean, full, maxBytes)
	case ".docx", ".pptx", ".xlsx", ".epub":
		return previewOffice(root, clean, full, ext, maxBytes)
	case ".pdf":
		return previewPDF(root, clean, full, maxBytes)
	case ".zip", ".jar", ".war", ".ear", ".whl", ".apk":
		return previewArchive(root, clean, full, "zip", maxBytes)
	case ".tar":
		return previewArchive(root, clean, full, "tar", maxBytes)
	case ".tar.gz", ".tgz":
		return previewArchive(root, clean, full, "targz", maxBytes)
	case ".tar.bz2", ".tbz2":
		return previewArchive(root, clean, full, "tarbz2", maxBytes)
	case ".sqlite", ".sqlite3", ".db", ".db3":
		return previewSQLite(root, clean, full)
	}
	view, err := s.Read(workspace, clean, maxBytes)
	if err != nil {
		return FileView{}, err
	}
	view.Kind = "text"
	return view, nil
}

func previewMedia(root, path, full, ext, mime string) (FileView, error) {
	f, info, err := openResolvedFile(root, full)
	if err != nil {
		return FileView{}, err
	}
	defer f.Close()
	view := FileView{Path: path, Size: info.Size(), MIMEType: mime, Kind: "image"}
	base := strings.TrimPrefix(ext, ".")
	if base == "mp4" || base == "webm" || base == "mov" || base == "m4v" {
		view.Kind = "video"
	} else if base == "mp3" || base == "wav" || base == "m4a" || base == "ogg" || base == "flac" {
		view.Kind = "audio"
	}
	if info.Size() > mediaLimit {
		view.Truncated = true
		view.Notice = "media-too-large"
		return view, nil
	}
	data, err := io.ReadAll(io.LimitReader(f, mediaLimit+1))
	if err != nil {
		return FileView{}, err
	}
	if int64(len(data)) > mediaLimit {
		view.Size = int64(len(data))
		view.Truncated = true
		view.Notice = "media-too-large"
		return view, nil
	}
	view.DataURL = "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data)
	return view, nil
}

type notebookDoc struct {
	Cells []struct {
		CellType string          `json:"cell_type"`
		Source   json.RawMessage `json:"source"`
	} `json:"cells"`
}

func cellSource(raw json.RawMessage) string {
	var text string
	if json.Unmarshal(raw, &text) == nil {
		return text
	}
	var lines []string
	if json.Unmarshal(raw, &lines) == nil {
		return strings.Join(lines, "")
	}
	return ""
}

const maxNotebookBytes = 64 << 20

func previewNotebook(root, path, full string, maxBytes int) (FileView, error) {
	f, info, err := openResolvedFile(root, full)
	if err != nil {
		return FileView{}, err
	}
	defer f.Close()
	if info.Size() > maxNotebookBytes {
		return FileView{}, fmt.Errorf("notebook is too large to preview (limit %d MB)", maxNotebookBytes>>20)
	}
	data, err := io.ReadAll(io.LimitReader(f, maxNotebookBytes+1))
	if err != nil {
		return FileView{}, err
	}
	if len(data) > maxNotebookBytes {
		return FileView{}, fmt.Errorf("notebook is too large to preview (limit %d MB)", maxNotebookBytes>>20)
	}
	var doc notebookDoc
	if err := json.Unmarshal(data, &doc); err != nil {
		return FileView{}, errors.New("not a valid Jupyter notebook")
	}
	var b strings.Builder
	for i, cell := range doc.Cells {
		fmt.Fprintf(&b, "## Cell %d (%s)\n\n%s\n\n", i, cell.CellType, cellSource(cell.Source))
		if b.Len() > maxBytes {
			break
		}
	}
	view := FileView{Path: path, Size: info.Size(), Kind: "notebook"}
	view.Text, view.Truncated = clipText(b.String(), maxBytes)
	return view, nil
}

func previewOffice(root, path, full, ext string, maxBytes int) (FileView, error) {
	f, info, err := openResolvedFile(root, full)
	if err != nil {
		return FileView{}, fmt.Errorf("open %s: %w", ext, err)
	}
	defer f.Close()
	size := info.Size()
	reader, err := zip.NewReader(f, size)
	if err != nil {
		return FileView{}, fmt.Errorf("open %s: %w", ext, err)
	}
	if len(reader.File) > maxArchiveEntriesScan {
		return FileView{}, fmt.Errorf("%s contains too many entries (%d)", ext, len(reader.File))
	}
	files := make(map[string]*zip.File, len(reader.File))
	var names []string
	for _, f := range reader.File {
		if _, exists := files[f.Name]; !exists {
			files[f.Name] = f
		}
		names = append(names, f.Name)
	}
	sort.Strings(names)
	var b strings.Builder
	anyTruncated := false
	switch ext {
	case ".docx":
		truncated, err := appendZipText(&b, files, "word/document.xml", "w:t", "w:p", maxBytes)
		if err != nil {
			return FileView{}, err
		}
		anyTruncated = anyTruncated || truncated
	case ".pptx":
		for _, name := range names {
			if strings.HasPrefix(name, "ppt/slides/slide") && strings.HasSuffix(name, ".xml") {
				if b.Len() > 0 {
					b.WriteString("\n\n")
				}
				truncated, _ := appendZipText(&b, files, name, "a:t", "a:p", maxBytes-b.Len())
				anyTruncated = anyTruncated || truncated
			}
		}
	case ".xlsx":
		truncated, err := appendXLSX(&b, files, names, maxBytes)
		if err != nil {
			return FileView{}, err
		}
		anyTruncated = anyTruncated || truncated
	case ".epub":
		const maxHTML = 2000
		htmlCount := 0
		for _, name := range names {
			lower := strings.ToLower(name)
			if strings.HasSuffix(lower, ".xhtml") || strings.HasSuffix(lower, ".html") || strings.HasSuffix(lower, ".htm") {
				if htmlCount >= maxHTML {
					anyTruncated = true
					break
				}
				htmlCount++
				text, truncated, err := readZipFileFromMap(files, name, maxBytes)
				if truncated {
					anyTruncated = true
				}
				if err == nil {
					_, body := extractHTML(string(text))
					b.WriteString(body)
					b.WriteString("\n\n")
				}
			}
			if b.Len() > maxBytes {
				anyTruncated = true
				break
			}
		}
	}
	view := FileView{Path: path, Size: size, Kind: "document"}
	view.Text, view.Truncated = clipText(b.String(), maxBytes)
	view.Truncated = view.Truncated || anyTruncated
	if strings.TrimSpace(view.Text) == "" {
		view.Notice = "no-text"
	}
	return view, nil
}

func readZipFile(r *zip.Reader, name string, max int) ([]byte, error) {
	for _, f := range r.File {
		if f.Name == name {
			data, _, err := readZipEntry(f, max)
			return data, err
		}
	}
	return nil, errors.New("entry not found")
}

func readZipFileFromMap(files map[string]*zip.File, name string, max int) ([]byte, bool, error) {
	f := files[name]
	if f == nil {
		return nil, false, errors.New("entry not found")
	}
	return readZipEntry(f, max)
}

func readZipEntry(f *zip.File, max int) ([]byte, bool, error) {
	rc, err := f.Open()
	if err != nil {
		return nil, false, err
	}
	defer rc.Close()
	if max <= 0 {
		max = 512 << 10
	}
	data, err := io.ReadAll(io.LimitReader(rc, int64(max)+1))
	if err != nil {
		return nil, false, err
	}
	if len(data) > max {
		return data[:max], true, nil
	}
	return data, false, nil
}

// appendZipText collects text inside wantTag elements, starts a new line on
// each endTag with namespace prefix. The local tag names replace the prefix.
func appendZipText(b *strings.Builder, files map[string]*zip.File, name, wantTag, endTag string, max int) (bool, error) {
	if max <= 0 {
		return true, nil
	}
	data, truncated, err := readZipFileFromMap(files, name, max*2+1024)
	if err != nil {
		return false, err
	}
	want := wantTag[strings.Index(wantTag, ":")+1:]
	end := endTag[strings.Index(endTag, ":")+1:]
	dec := xml.NewDecoder(bytes.NewReader(data))
	inText := false
	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			if t.Name.Local == want {
				inText = true
			}
		case xml.EndElement:
			if t.Name.Local == want {
				inText = false
			} else if t.Name.Local == end {
				b.WriteString("\n")
			}
		case xml.CharData:
			if inText {
				b.Write(t)
			}
		}
		if b.Len() > max {
			return true, nil
		}
	}
	return truncated, nil
}

func appendXLSX(b *strings.Builder, files map[string]*zip.File, names []string, max int) (bool, error) {
	anyTruncated := false
	var shared []string
	if data, truncated, err := readZipFileFromMap(files, "xl/sharedStrings.xml", 4<<20); err == nil {
		anyTruncated = anyTruncated || truncated
		dec := xml.NewDecoder(bytes.NewReader(data))
		cur := strings.Builder{}
		inSI, inT := false, false
		for {
			tok, err := dec.Token()
			if err != nil {
				break
			}
			switch t := tok.(type) {
			case xml.StartElement:
				if t.Name.Local == "si" {
					inSI = true
					cur.Reset()
				} else if inSI && t.Name.Local == "t" {
					inT = true
				}
			case xml.EndElement:
				if t.Name.Local == "t" {
					inT = false
				} else if t.Name.Local == "si" {
					shared = append(shared, cur.String())
					inSI = false
				}
			case xml.CharData:
				if inT {
					cur.Write(t)
				}
			}
		}
	}
	for _, name := range names {
		if !strings.HasPrefix(name, "xl/worksheets/sheet") || !strings.HasSuffix(name, ".xml") {
			continue
		}
		data, truncated, err := readZipFileFromMap(files, name, max*2+1024)
		if err != nil {
			continue
		}
		anyTruncated = anyTruncated || truncated
		dec := xml.NewDecoder(bytes.NewReader(data))
		var row []string
		cellType := ""
		value := strings.Builder{}
		inCell, inValue, inV := false, false, false
		for {
			tok, err := dec.Token()
			if err != nil {
				break
			}
			switch t := tok.(type) {
			case xml.StartElement:
				switch t.Name.Local {
				case "row":
					row = row[:0]
				case "c":
					inCell = true
					cellType = ""
					value.Reset()
					for _, attr := range t.Attr {
						if attr.Name.Local == "t" {
							cellType = attr.Value
						}
					}
				case "v":
					if inCell {
						inV = true
					}
				case "is":
					inValue = true
				case "t":
					if inValue {
						cellType = "inlineStr"
						inV = true
					}
				}
			case xml.EndElement:
				switch t.Name.Local {
				case "v":
					inV = false
				case "t":
					if inValue {
						inV = false
					}
				case "is":
					inValue = false
				case "c":
					text := value.String()
					if cellType == "s" {
						if idx, err := strconv.Atoi(strings.TrimSpace(text)); err == nil && idx >= 0 && idx < len(shared) {
							text = shared[idx]
						}
					}
					row = append(row, text)
					inCell = false
				case "row":
					if len(row) > 0 {
						b.WriteString(strings.Join(row, "\t"))
						b.WriteString("\n")
					}
				}
			case xml.CharData:
				if inV {
					value.Write(t)
				}
			}
			if b.Len() > max {
				return true, nil
			}
		}
		b.WriteString("\n")
	}
	return anyTruncated, nil
}

type limitedStderr struct {
	buf bytes.Buffer
	max int
}

func (w *limitedStderr) Write(p []byte) (int, error) {
	total := len(p)
	if room := w.max - w.buf.Len(); room > 0 {
		if len(p) > room {
			p = p[:room]
		}
		w.buf.Write(p)
	}
	return total, nil
}

// outputLimited runs cmd and returns at most limit bytes of its stdout. It
// kills the command when the output passes the limit so a large file cannot
// grow memory without bound.
func outputLimited(cmd *exec.Cmd, limit int64) ([]byte, string, bool, error) {
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, "", false, err
	}
	stderr := &limitedStderr{max: 64 << 10}
	cmd.Stderr = stderr
	if err := cmd.Start(); err != nil {
		return nil, "", false, err
	}
	data, readErr := io.ReadAll(io.LimitReader(stdout, limit+1))
	truncated := int64(len(data)) > limit
	if truncated {
		data = data[:limit]
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return data, stderr.buf.String(), true, nil
	}
	waitErr := cmd.Wait()
	if readErr != nil {
		return nil, stderr.buf.String(), false, readErr
	}
	if waitErr != nil {
		return nil, stderr.buf.String(), false, waitErr
	}
	return data, stderr.buf.String(), false, nil
}

func previewPDF(root, path, full string, maxBytes int) (FileView, error) {
	bin, err := exec.LookPath("pdftotext")
	if err != nil {
		return FileView{}, errors.New("PDF preview needs the pdftotext command on PATH")
	}
	f, info, err := openResolvedFile(root, full)
	if err != nil {
		return FileView{}, err
	}
	defer f.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	// Pass the validated file over stdin so pdftotext never re-resolves the path.
	cmd := exec.CommandContext(ctx, bin, "-", "-")
	cmd.Stdin = f
	out, stderr, truncated, err := outputLimited(cmd, int64(maxBytes))
	if err != nil {
		detail := strings.TrimSpace(stderr)
		if detail != "" {
			return FileView{}, fmt.Errorf("extract PDF text: %w: %s", err, detail)
		}
		return FileView{}, fmt.Errorf("extract PDF text: %w", err)
	}
	view := FileView{Path: path, Size: info.Size(), Kind: "pdf", Truncated: truncated}
	view.Text = string(out)
	if strings.TrimSpace(view.Text) == "" {
		view.Notice = "pdf-scanned"
	}
	return view, nil
}

func previewArchive(root, path, full, kind string, maxBytes int) (FileView, error) {
	f, info, err := openResolvedFile(root, full)
	if err != nil {
		return FileView{}, err
	}
	defer f.Close()
	view := FileView{Path: path, Size: info.Size(), Kind: "archive"}
	switch kind {
	case "zip":
		r, err := zip.NewReader(f, info.Size())
		if err != nil {
			return FileView{}, fmt.Errorf("open zip: %w", err)
		}
		for _, entry := range r.File {
			view.Entries = append(view.Entries, ArchiveEntry{Name: entry.Name, Size: int64(entry.UncompressedSize64)})
			if len(view.Entries) >= 500 {
				view.Truncated = true
				break
			}
		}
	default:
		var reader io.Reader = f
		if kind == "targz" {
			gz, err := gzip.NewReader(f)
			if err != nil {
				return FileView{}, fmt.Errorf("open gzip: %w", err)
			}
			defer gz.Close()
			reader = io.LimitReader(gz, maxArchiveDecompressed+1)
		} else if kind == "tarbz2" {
			reader = io.LimitReader(bzip2.NewReader(f), maxArchiveDecompressed+1)
		}
		tarReader := tar.NewReader(reader)
		seenHeaders := 0
		for {
			seenHeaders++
			if seenHeaders > maxArchiveEntriesScan {
				view.Truncated = true
				break
			}
			header, err := tarReader.Next()
			if err == io.EOF {
				break
			}
			if err != nil {
				return FileView{}, fmt.Errorf("read tar: %w", err)
			}
			if header.Typeflag == tar.TypeDir {
				continue
			}
			view.Entries = append(view.Entries, ArchiveEntry{Name: header.Name, Size: header.Size})
			if len(view.Entries) >= 500 {
				view.Truncated = true
				break
			}
		}
	}
	return view, nil
}

func previewMember(root, path, full, member string, maxBytes int) (FileView, error) {
	if member == "" || strings.HasPrefix(member, "/") || strings.Contains(member, "!") {
		return FileView{}, errors.New("invalid archive member")
	}
	for _, part := range strings.Split(strings.ReplaceAll(member, "\\", "/"), "/") {
		if part == ".." {
			return FileView{}, errors.New("invalid archive member")
		}
	}
	f, info, err := openResolvedFile(root, full)
	if err != nil {
		return FileView{}, err
	}
	defer f.Close()
	lower := strings.ToLower(path)
	var data []byte
	if strings.HasSuffix(lower, ".zip") || strings.HasSuffix(lower, ".jar") || strings.HasSuffix(lower, ".war") ||
		strings.HasSuffix(lower, ".ear") || strings.HasSuffix(lower, ".whl") || strings.HasSuffix(lower, ".apk") {
		var r *zip.Reader
		r, err = zip.NewReader(f, info.Size())
		if err == nil {
			data, err = readZipFile(r, member, maxBytes+1)
		}
	} else {
		var reader io.Reader = f
		if strings.HasSuffix(lower, ".gz") || strings.HasSuffix(lower, ".tgz") {
			var gz *gzip.Reader
			gz, err = gzip.NewReader(f)
			if err == nil {
				defer gz.Close()
				reader = io.LimitReader(gz, maxArchiveDecompressed+1)
			}
		} else if strings.HasSuffix(lower, ".bz2") || strings.HasSuffix(lower, ".tbz2") {
			reader = io.LimitReader(bzip2.NewReader(f), maxArchiveDecompressed+1)
		}
		if err == nil {
			tarReader := tar.NewReader(reader)
			seenHeaders := 0
			for {
				seenHeaders++
				if seenHeaders > maxArchiveEntriesScan {
					err = errors.New("archive contains too many entries")
					break
				}
				header, nextErr := tarReader.Next()
				if nextErr == io.EOF {
					err = errors.New("archive member not found")
					break
				}
				if nextErr != nil {
					err = nextErr
					break
				}
				if header.Name == member {
					data, err = io.ReadAll(io.LimitReader(tarReader, int64(maxBytes)+1))
					break
				}
			}
		}
	}
	if err != nil {
		return FileView{}, err
	}
	truncated := len(data) > maxBytes
	if truncated {
		data = data[:maxBytes]
	}
	view := FileView{Path: path + "!" + member, Size: int64(len(data)), Kind: "text", Truncated: truncated}
	if bytes.IndexByte(data, 0) >= 0 {
		view.Binary = true
		return view, nil
	}
	var clip bool
	view.Text, clip = clipText(string(data), maxBytes)
	view.Truncated = view.Truncated || clip
	return view, nil
}

func previewSQLite(root, path, full string) (FileView, error) {
	bin, err := exec.LookPath("sqlite3")
	if err != nil {
		return FileView{}, errors.New("SQLite preview needs the sqlite3 command on PATH")
	}
	f, info, err := openResolvedFile(root, full)
	if err != nil {
		return FileView{}, err
	}
	defer f.Close()
	size := info.Size()
	anyTruncated := false
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	run := func(sql string) (string, error) {
		target := full
		var cmd *exec.Cmd
		if runtime.GOOS != "windows" {
			// Pass the validated file descriptor on Unix so sqlite3 cannot follow a swapped symlink.
			if _, seekErr := f.Seek(0, io.SeekStart); seekErr != nil {
				return "", seekErr
			}
			target = "/dev/fd/3"
			cmd = exec.CommandContext(ctx, bin, "-safe", "-readonly", "-json", target, sql)
			cmd.ExtraFiles = []*os.File{f}
		} else {
			cmd = exec.CommandContext(ctx, bin, "-safe", "-readonly", "-json", target, sql)
		}
		out, stderr, truncated, err := outputLimited(cmd, 512<<10)
		if err != nil {
			detail := strings.TrimSpace(stderr)
			if detail != "" {
				return "", fmt.Errorf("%w: %s", err, detail)
			}
			return "", err
		}
		if truncated {
			anyTruncated = true
		}
		return strings.TrimSpace(string(out)), nil
	}
	tablesJSON, err := run("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') ORDER BY name;")
	if err != nil {
		return FileView{}, fmt.Errorf("read SQLite database: %w", err)
	}
	var tables []struct {
		Name string `json:"name"`
		Type string `json:"type"`
	}
	if tablesJSON != "" {
		if err := json.Unmarshal([]byte(tablesJSON), &tables); err != nil {
			return FileView{}, err
		}
	}
	var b strings.Builder
	notice := ""
	if len(tables) == 0 {
		notice = "no-tables"
	}
	for i, table := range tables {
		if ctx.Err() != nil {
			notice = "timed-out"
			break
		}
		if i >= 20 {
			notice = "tables-omitted"
			break
		}
		fmt.Fprintf(&b, "## %s (%s)\n\n", table.Name, table.Type)
		quoted := strings.ReplaceAll(table.Name, `"`, `""`)
		if schema, err := run(fmt.Sprintf("SELECT sql FROM sqlite_master WHERE name = '%s';", strings.ReplaceAll(table.Name, "'", "''"))); err == nil && schema != "" {
			b.WriteString(schema)
			b.WriteString("\n\n")
		}
		if rows, err := run(fmt.Sprintf(`SELECT * FROM "%s" LIMIT 5;`, quoted)); err == nil && rows != "" {
			b.WriteString(rows)
			b.WriteString("\n\n")
		}
	}
	view := FileView{Path: path, Size: size, Kind: "database", Notice: notice, Truncated: anyTruncated}
	var clip bool
	view.Text, clip = clipText(b.String(), 512<<10)
	view.Truncated = view.Truncated || clip
	return view, nil
}

func clipText(text string, max int) (string, bool) {
	if len(text) <= max {
		return text, false
	}
	// Back up to a valid UTF-8 rune boundary so multi-byte characters are not split.
	for max > 0 && !utf8.RuneStart(text[max]) {
		max--
	}
	return text[:max], true
}

func asciiLower(s string) string {
	b := []byte(s)
	for i, c := range b {
		if c >= 'A' && c <= 'Z' {
			b[i] = c + ('a' - 'A')
		}
	}
	return string(b)
}

// ReadDocument returns text for a PDF or Office document inside the
// workspace. Other file types stay with Preview and the text read tools.
func (s *Service) ReadDocument(workspace, rel string, maxBytes int) (FileView, error) {
	ext := strings.ToLower(filepath.Ext(rel))
	switch ext {
	case ".pdf", ".docx", ".pptx", ".xlsx", ".epub":
	default:
		return FileView{}, errors.New("only PDF and Office documents are supported")
	}
	view, err := s.Preview(workspace, rel, maxBytes)
	if err != nil {
		return FileView{}, err
	}
	return view, nil
}

// SearchResult is one web search hit.
type SearchResult struct {
	Title   string `json:"title"`
	URL     string `json:"url"`
	Snippet string `json:"snippet"`
}

var (
	searchAnchor  = regexp.MustCompile(`(?is)<a\b([^>]*\bclass="[^"]*result__a[^"]*"[^>]*)>(.*?)</a>`)
	searchSnippet = regexp.MustCompile(`(?is)<a\b[^>]*\bclass="[^"]*result__snippet[^"]*"[^>]*>(.*?)</a>`)
	searchHref    = regexp.MustCompile(`(?i)\bhref="([^"]*)"`)
	searchTags    = regexp.MustCompile(`(?s)<[^>]*>`)
)

// SearchWeb runs a web search through DuckDuckGo HTML and returns a small
// list of public results. It uses the same public-address dialer as FetchURL.
func (s *Service) SearchWeb(query string, limit int) ([]SearchResult, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return nil, errors.New("search query is empty")
	}
	if len(query) > 300 {
		return nil, errors.New("search query is too long")
	}
	if limit <= 0 || limit > 10 {
		limit = 6
	}
	endpoint := "https://html.duckduckgo.com/html/?q=" + url.QueryEscape(query)
	req, err := http.NewRequest(http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; PiS web search)")
	resp, err := publicHTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("search returned HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	return parseSearchHTML(string(data), limit), nil
}

func parseSearchHTML(source string, limit int) []SearchResult {
	anchorMatches := searchAnchor.FindAllStringSubmatchIndex(source, -1)
	snippetMatches := searchSnippet.FindAllStringSubmatchIndex(source, -1)
	out := make([]SearchResult, 0, limit)
	seen := map[string]bool{}
	snippetIndex := 0
	for i, match := range anchorMatches {
		if len(out) >= limit {
			break
		}
		attrs := source[match[2]:match[3]]
		rawTitle := source[match[4]:match[5]]
		href := searchHref.FindStringSubmatch(attrs)
		if len(href) < 2 {
			continue
		}
		link := decodeSearchLink(html.UnescapeString(href[1]))
		parsed, err := url.Parse(link)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
			continue
		}
		host := strings.ToLower(parsed.Hostname())
		if host == "localhost" || strings.HasSuffix(host, ".local") {
			continue
		}
		if ip := net.ParseIP(host); ip != nil && !publicIP(ip) {
			continue
		}
		if seen[link] {
			continue
		}
		title := clipSearchText(cleanSearchText(rawTitle), 200)
		if title == "" {
			continue
		}
		nextAnchor := len(source)
		if i+1 < len(anchorMatches) {
			nextAnchor = anchorMatches[i+1][0]
		}
		anchorEnd := match[1]
		for snippetIndex < len(snippetMatches) && snippetMatches[snippetIndex][0] < anchorEnd {
			snippetIndex++
		}
		snippet := ""
		if snippetIndex < len(snippetMatches) && snippetMatches[snippetIndex][0] < nextAnchor {
			sm := snippetMatches[snippetIndex]
			snippet = clipSearchText(cleanSearchText(source[sm[2]:sm[3]]), 400)
			snippetIndex++
		}
		seen[link] = true
		out = append(out, SearchResult{Title: title, URL: link, Snippet: snippet})
	}
	return out
}

func clipSearchText(value string, max int) string {
	runes := []rune(value)
	if len(runes) <= max {
		return value
	}
	return string(runes[:max])
}

func decodeSearchLink(link string) string {
	link = strings.TrimSpace(link)
	if strings.HasPrefix(link, "//") {
		link = "https:" + link
	}
	parsed, err := url.Parse(link)
	if err != nil {
		return ""
	}
	host := strings.ToLower(parsed.Hostname())
	if host == "duckduckgo.com" || strings.HasSuffix(host, ".duckduckgo.com") {
		if target := parsed.Query().Get("uddg"); target != "" {
			return target
		}
	}
	return link
}

func cleanSearchText(raw string) string {
	text := searchTags.ReplaceAllString(raw, " ")
	text = html.UnescapeString(text)
	return strings.Join(strings.Fields(text), " ")
}

// FetchURL fetches a web page and extracts its visible text.
func (s *Service) FetchURL(raw string) (FileView, error) {
	return FetchURL(raw)
}

// FetchURL fetches a web page and extracts its visible text.
func FetchURL(raw string) (FileView, error) {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return FileView{}, errors.New("only http and https URLs are supported")
	}
	resp, err := publicHTTPClient.Get(parsed.String())
	if err != nil {
		return FileView{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return FileView{}, fmt.Errorf("page returned HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, (2<<20)+1))
	if err != nil {
		return FileView{}, err
	}
	sourceTruncated := len(data) > 2<<20
	if sourceTruncated {
		data = data[:2<<20]
	}
	title, text := extractHTML(string(data))
	view := FileView{
		Path:      parsed.String(),
		Size:      int64(len(data)),
		Kind:      "web",
		MIMEType:  "text/html",
		Truncated: sourceTruncated,
	}
	if title != "" {
		text = title + "\n\n" + text
	}
	var clip bool
	view.Text, clip = clipText(text, 512<<10)
	view.Truncated = view.Truncated || clip
	return view, nil
}

// safeTransport resolves each host at connect time and refuses loopback,
// private, link-local, and multicast addresses. DNS rebinding cannot bypass
// the check because the dialer connects to the checked IP address.
func safeTransport() *http.Transport {
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	return &http.Transport{
		Proxy: nil,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
			if err != nil {
				return nil, err
			}
			if len(ips) == 0 {
				return nil, errors.New("host has no addresses")
			}
			for _, ip := range ips {
				if !publicIP(ip.IP) {
					return nil, fmt.Errorf("refusing private or local address %s", host)
				}
			}
			var lastErr error
			for _, ip := range ips {
				conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.IP.String(), port))
				if err == nil {
					return conn, nil
				}
				lastErr = err
			}
			return nil, lastErr
		},
	}
}

func publicIP(ip net.IP) bool {
	if ip == nil || !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() ||
		ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() ||
		ip.IsMulticast() {
		return false
	}
	if v4 := ip.To4(); v4 != nil && v4[0] == 100 && v4[1] >= 64 && v4[1] <= 127 {
		return false
	}
	return true
}

func extractHTML(source string) (string, string) {
	var title, body strings.Builder
	inTitle := false
	// A small tokenizer avoids a dependency: strip tags while keeping block breaks.
	scanner := bufio.NewScanner(strings.NewReader(source))
	scanner.Buffer(make([]byte, 64<<10), 4<<20)
	var raw strings.Builder
	for scanner.Scan() {
		raw.WriteString(scanner.Text())
		raw.WriteByte('\n')
	}
	text := raw.String()
	// Use byte-preserving ASCII lowercasing so offsets into text and lower stay 1:1.
	lower := asciiLower(text)
	for i := 0; i < len(text); {
		if text[i] == '<' {
			end := strings.IndexByte(text[i:], '>')
			if end < 0 {
				break
			}
			tag := asciiLower(strings.TrimSpace(text[i+1 : i+end]))
			if tag == "title" || strings.HasPrefix(tag, "title ") || strings.HasPrefix(tag, "title\t") || strings.HasPrefix(tag, "title\n") {
				inTitle = true
			} else if tag == "/title" || strings.HasPrefix(tag, "/title ") || strings.HasPrefix(tag, "/title\t") {
				inTitle = false
			}
			if tag == "script" || strings.HasPrefix(tag, "script ") || strings.HasPrefix(tag, "script\t") ||
				tag == "style" || strings.HasPrefix(tag, "style ") || strings.HasPrefix(tag, "style\t") ||
				tag == "noscript" || strings.HasPrefix(tag, "noscript ") || strings.HasPrefix(tag, "noscript\t") {
				tagName := strings.Fields(tag)[0]
				stop := strings.Index(lower[i:], "</"+tagName+">")
				if stop >= 0 {
					i += stop + len("</"+tagName+">")
					continue
				}
			}
			if strings.HasPrefix(tag, "/p") || strings.HasPrefix(tag, "/div") || strings.HasPrefix(tag, "/li") ||
				strings.HasPrefix(tag, "br") || strings.HasPrefix(tag, "/h") || strings.HasPrefix(tag, "/tr") {
				body.WriteByte('\n')
			}
			i += end + 1
			continue
		}
		next := strings.IndexByte(text[i:], '<')
		if next < 0 {
			next = len(text) - i
		}
		chunk := html.UnescapeString(text[i : i+next])
		if inTitle {
			title.WriteString(chunk)
		} else {
			body.WriteString(chunk)
		}
		i += next
	}
	clean := func(s string) string {
		lines := strings.Split(s, "\n")
		out := make([]string, 0, len(lines))
		for _, line := range lines {
			if trimmed := strings.TrimSpace(line); trimmed != "" {
				out = append(out, trimmed)
			}
		}
		return strings.Join(out, "\n")
	}
	return clean(title.String()), clean(body.String())
}
