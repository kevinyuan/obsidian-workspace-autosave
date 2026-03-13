/*
 * Workspace Autosave
 * - On startup: load the last-active workspace (from workspaces.json "active" field)
 * - On layout change: debounce-save to the currently active workspace
 * - Show file extensions in tab titles (monkey-patched)
 * - Mobile-safe: skips load/save on iOS/Android (layout types are incompatible)
 */
"use strict";

const { Plugin, PluginSettingTab, Setting, WorkspaceLeaf } = require("obsidian");

const DEFAULT_WS_NAME = "my";

const DEFAULT_SETTINGS = {
  debounceMs: 5000,
  showExtensions: true,
};

class WorkspaceAutosaveSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Save delay")
      .setDesc("Seconds to wait after a layout change before saving. Lower = more frequent saves.")
      .addSlider((slider) =>
        slider
          .setLimits(1, 60, 1)
          .setValue(this.plugin.settings.debounceMs / 1000)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.debounceMs = value * 1000;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Show file extensions in tab titles")
      .setDesc('Display full filename including extension (e.g. "note.md" instead of "note").')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showExtensions)
          .onChange(async (value) => {
            this.plugin.settings.showExtensions = value;
            await this.plugin.saveSettings();
            if (value) {
              this.plugin._patchTabHeaders();
            } else {
              this.plugin._unpatchTabHeaders();
            }
          })
      );

    // Status info
    const activeWs = this.plugin._getActiveWsName();
    new Setting(containerEl)
      .setName("Active workspace")
      .setDesc(`Currently tracking: "${activeWs}"`)
      .addButton((btn) =>
        btn
          .setButtonText("Save now")
          .onClick(() => {
            this.plugin._saveWorkspace();
            btn.setButtonText("Saved ✓");
            setTimeout(() => btn.setButtonText("Save now"), 2000);
          })
      );
  }
}

class WorkspaceAutosavePlugin extends Plugin {
  _timer = null;
  _origUpdateHeader = null;
  settings = { ...DEFAULT_SETTINGS };

  async onload() {
    await this.loadSettings();
    this.addSettingTab(new WorkspaceAutosaveSettingTab(this.app, this));

    if (this.settings.showExtensions) {
      this._patchTabHeaders();
    }

    // Wait for layout to be ready, then load the active workspace
    this.app.workspace.onLayoutReady(() => {
      this._loadWorkspace();
    });

    // Auto-save on layout changes (debounced)
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this._debouncedSave();
      })
    );
  }

  onunload() {
    if (this._timer) clearTimeout(this._timer);
    // Save one last time on unload
    this._saveWorkspace();
    this._unpatchTabHeaders();
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  /* ── Tab extension patch ─────────────────────────────────── */

  _patchTabHeaders() {
    if (this._origUpdateHeader) return; // already patched
    const self = this;
    this._origUpdateHeader = WorkspaceLeaf.prototype.updateHeader;

    WorkspaceLeaf.prototype.updateHeader = function () {
      self._origUpdateHeader.call(this);
      if (!self.settings.showExtensions) return;
      const file = this.view?.file;
      if (!file) return;
      const titleEl = this.tabHeaderInnerTitleEl;
      if (titleEl && titleEl.textContent !== file.name) {
        titleEl.textContent = file.name;
      }
    };

    this.app.workspace.iterateAllLeaves((leaf) => leaf.updateHeader());
  }

  _unpatchTabHeaders() {
    if (this._origUpdateHeader) {
      WorkspaceLeaf.prototype.updateHeader = this._origUpdateHeader;
      this._origUpdateHeader = null;
      this.app.workspace.iterateAllLeaves((leaf) => leaf.updateHeader());
    }
  }

  /* ── Workspace autosave ──────────────────────────────────── */

  _getActiveWsName() {
    const workspaces = this.app.internalPlugins?.plugins?.workspaces;
    if (!workspaces?.enabled) return DEFAULT_WS_NAME;
    return workspaces.instance?.activeWorkspace || DEFAULT_WS_NAME;
  }

  _loadWorkspace() {
    // Don't load desktop workspaces on mobile — left panel type is "split" on
    // desktop but "mobile-drawer" on iOS/Android; loading a desktop layout onto
    // mobile overwrites the mobile-drawer and causes a blank left sidebar.
    if (this.app.isMobile) return;

    const workspaces = this.app.internalPlugins?.plugins?.workspaces;
    if (!workspaces?.enabled) return;

    const instance = workspaces.instance;
    const wsName = this._getActiveWsName();
    if (instance && instance.workspaces?.[wsName]) {
      instance.loadWorkspace(wsName);
    }
  }

  _saveWorkspace() {
    // Don't save on mobile — layout types differ; would corrupt desktop workspaces.
    if (this.app.isMobile) return;

    const workspaces = this.app.internalPlugins?.plugins?.workspaces;
    if (!workspaces?.enabled) return;

    // Guard: don't save if file-explorer isn't present (broken/initializing state)
    if (this.app.workspace.getLeavesOfType("file-explorer").length === 0) return;

    const instance = workspaces.instance;
    if (instance) {
      instance.saveWorkspace(this._getActiveWsName());
    }
  }

  _debouncedSave() {
    if (this._timer) clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      this._saveWorkspace();
      this._timer = null;
    }, this.settings.debounceMs);
  }
}

module.exports = WorkspaceAutosavePlugin;
