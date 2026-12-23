package settings

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOpenMissingUsesDefaults(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.Theme != ThemeSystem || cfg.Permissions.Policy != PolicySmart {
		t.Fatalf("unexpected defaults: %+v", cfg)
	}
	if _, err := os.Stat(filepath.Join(dir, "settings.json")); !os.IsNotExist(err) {
		t.Fatalf("Open wrote a file without an update: %v", err)
	}
}

func TestCorruptFileKeepsDefaultsAndReports(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err == nil {
		t.Fatal("want load error")
	}
	if store.Snapshot().Theme != ThemeSystem {
		t.Fatal("corrupt file should fall back to defaults")
	}
}

func TestUpdateRoundTripAndValidation(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Update(func(c *Settings) error {
		c.Theme = ThemeDark
		c.CodeFontSize = 999
		c.Permissions.Policy = PolicyAsk
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	again, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := again.Snapshot()
	if cfg.Theme != ThemeDark || cfg.Permissions.Policy != PolicyAsk {
		t.Fatalf("round trip lost values: %+v", cfg)
	}
	if cfg.CodeFontSize < 10 || cfg.CodeFontSize > 22 {
		t.Fatalf("merge should clamp code font size, got %d", cfg.CodeFontSize)
	}
}

func TestUpdateFailureDoesNotMutateStoredSettings(t *testing.T) {
	blocker := filepath.Join(t.TempDir(), "not-a-directory")
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	store := &Store{path: filepath.Join(blocker, "settings.json"), cfg: Defaults()}
	store.cfg.Recents = []Recent{
		{Path: "/a", Name: "A"},
		{Path: "/b", Name: "B"},
		{Path: "/c", Name: "C"},
	}
	err := store.Update(func(c *Settings) error {
		next := c.Recents[:0]
		for _, r := range c.Recents {
			if r.Path != "/b" {
				next = append(next, r)
			}
		}
		c.Recents = next
		return nil
	})
	if err == nil {
		t.Fatal("write to an invalid path succeeded")
	}
	got := store.Snapshot().Recents
	if len(got) != 3 || got[0].Name != "A" || got[1].Name != "B" || got[2].Name != "C" {
		t.Fatalf("failed update changed stored recents: %+v", got)
	}
}

func TestUpdateBacksUpCorruptFile(t *testing.T) {
	dir := t.TempDir()
	original := []byte("{")
	path := filepath.Join(dir, "settings.json")
	if err := os.WriteFile(path, original, 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err == nil {
		t.Fatal("want load error")
	}
	if err := store.Update(func(cfg *Settings) error {
		cfg.Theme = ThemeDark
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	backups, err := filepath.Glob(path + ".corrupt-*")
	if err != nil {
		t.Fatal(err)
	}
	if len(backups) != 1 {
		t.Fatalf("backups = %v, want one", backups)
	}
	kept, err := os.ReadFile(backups[0])
	if err != nil {
		t.Fatal(err)
	}
	if string(kept) != string(original) {
		t.Fatalf("backup = %q, want %q", kept, original)
	}
	again, err := Open(dir)
	if err != nil {
		t.Fatalf("updated settings did not parse: %v", err)
	}
	if again.Snapshot().Theme != ThemeDark {
		t.Fatal("update did not write the new settings")
	}
}

func TestSendOnEnterDefaultsForOldFile(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"version":1,"theme":"dark"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if !cfg.SendOnEnter {
		t.Fatal("a version 1 file must keep Enter as the send key")
	}
	if cfg.Version != Version {
		t.Fatalf("version = %d, want %d", cfg.Version, Version)
	}
}

func TestLanguageValidation(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"language":"zh"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if got := store.Snapshot().Language; got != "zh" {
		t.Fatalf("language = %q, want zh", got)
	}
	if err := store.Update(func(c *Settings) error {
		c.Language = "fr"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	again, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if got := again.Snapshot().Language; got != "auto" {
		t.Fatalf("invalid language = %q, want auto", got)
	}
}

func TestPiBundledRoundTrip(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if store.Snapshot().PiBundled {
		t.Fatal("automatic discovery must be the default")
	}
	if err := store.Update(func(c *Settings) error {
		c.PiBundled = true
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	again, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if !again.Snapshot().PiBundled {
		t.Fatal("the bundled choice did not persist")
	}
}

func TestSnapshotCopiesMapsAndSlices(t *testing.T) {
	store := &Store{cfg: Defaults()}
	store.cfg.Trust["/x"] = TrustTrusted
	store.cfg.TrustResources["/x"] = "fp"
	store.cfg.Recents = append(store.cfg.Recents, Recent{Path: "/x", Name: "x"})
	snap := store.Snapshot()
	snap.Trust["/x"] = TrustUntrusted
	snap.TrustResources["/x"] = "changed"
	snap.Recents[0].Name = "changed"
	if store.cfg.Trust["/x"] != TrustTrusted || store.cfg.TrustResources["/x"] != "fp" || store.cfg.Recents[0].Name != "x" {
		t.Fatal("Snapshot leaked mutable state")
	}
}

func TestVersion7ClearsTrustDecisions(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"version":6,"trust":{"/x":"trusted"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.Version != Version || len(cfg.Trust) != 0 {
		t.Fatalf("version = %d, trust = %v; earlier decisions have no resource set", cfg.Version, cfg.Trust)
	}
}

func TestPaletteDefaultsMigratesAndValidates(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"version":2,"theme":"dark"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.Palette != PaletteAmber {
		t.Fatalf("palette = %q, want amber", cfg.Palette)
	}
	if cfg.Version != Version {
		t.Fatalf("version = %d, want %d", cfg.Version, Version)
	}
	if err := store.Update(func(c *Settings) error {
		c.Palette = PaletteTeal
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	again, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if got := again.Snapshot().Palette; got != PaletteTeal {
		t.Fatalf("palette = %q, want teal", got)
	}
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"version":3,"palette":"neon"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	invalid, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if got := invalid.Snapshot().Palette; got != PaletteAmber {
		t.Fatalf("invalid palette = %q, want amber", got)
	}
}

// An older file must not keep a zero interval or a disabled safety switch
// that the user never chose.
func TestUpdateDefaultsForOldFile(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"version":4,"checkInterval":30}`), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.CheckInterval != DefaultCheckInterval {
		t.Fatalf("interval = %d, want %d", cfg.CheckInterval, DefaultCheckInterval)
	}
	if !cfg.ShowUpdateButton || !cfg.ResumeAfterUpdate || !cfg.BlockUpdateWhileRunning {
		t.Fatalf("update switches lost: %+v", cfg)
	}
}

func TestFontSettingsMigratePersistAndValidate(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"version":11,"theme":"dark"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := store.Snapshot()
	if cfg.CodeFontFamily != "system" || cfg.TextFontFamily != "system" || cfg.TextFontSize != DefaultTextFontSize {
		t.Fatalf("font defaults = %q, %q, %v", cfg.CodeFontFamily, cfg.TextFontFamily, cfg.TextFontSize)
	}
	if cfg.Version != Version {
		t.Fatalf("version = %d, want %d", cfg.Version, Version)
	}
	if err := store.Update(func(c *Settings) error {
		c.CodeFontFamily = "jetbrains-mono"
		c.TextFontFamily = "serif"
		c.TextFontSize = 15.5
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	again, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	got := again.Snapshot()
	if got.CodeFontFamily != "jetbrains-mono" || got.TextFontFamily != "serif" || got.TextFontSize != 15.5 {
		t.Fatalf("font settings = %q, %q, %v", got.CodeFontFamily, got.TextFontFamily, got.TextFontSize)
	}
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"version":12,"codeFontFamily":"comic","textFontFamily":"papyrus","textFontSize":99}`), 0o600); err != nil {
		t.Fatal(err)
	}
	invalid, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	got = invalid.Snapshot()
	if got.CodeFontFamily != "system" || got.TextFontFamily != "system" || got.TextFontSize != DefaultTextFontSize {
		t.Fatalf("invalid font settings = %q, %q, %v", got.CodeFontFamily, got.TextFontFamily, got.TextFontSize)
	}
}

func TestAllPalettesValid(t *testing.T) {
	for _, id := range []Palette{
		PaletteAmber, PaletteGraphite, PaletteTeal, PaletteInk,
		PaletteRose, PaletteOlive, PalettePlum, PaletteForest,
	} {
		if !id.Valid() {
			t.Errorf("palette %q is not valid", id)
		}
	}
	if Palette("neon").Valid() {
		t.Fatal("unknown palette is valid")
	}
}

func TestCheckIntervalFallsBackWhenUnknown(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"version":5,"checkInterval":7}`), 0o600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if got := store.Snapshot().CheckInterval; got != DefaultCheckInterval {
		t.Fatalf("interval = %d, want the default", got)
	}
}
