import { debounce, Platform, PluginSettingTab, Setting, type App } from "obsidian";
import type KindredNotesPlugin from "./main";
import { FEWEST, foldersFrom, MOST } from "./settings-data";
import { describeOwn, plural } from "./view/words";

const TYPING_MS = 1500;

export class KindredSettingTab extends PluginSettingTab {
  private stop: (() => void) | undefined;

  constructor(
    app: App,
    private readonly plugin: KindredNotesPlugin,
  ) {
    super(app, plugin);
  }

  display(): void {
    this.hide();
    const { containerEl: el, plugin } = this;
    const { settings, core } = plugin;
    el.empty();

    new Setting(el)
      .setName("Number of related notes")
      .addSlider((slider) => slider.setLimits(FEWEST, MOST, 5).setValue(settings.count).setDynamicTooltip().onChange((value) => plugin.change({ count: value })));
    new Setting(el)
      .setName("Show at the bottom of notes")
      .setDesc("Lists related notes below the text of every note, as well as in the side panel.")
      .addToggle((toggle) => toggle.setValue(settings.atBottom).onChange((value) => plugin.change({ atBottom: value })));

    const folders = (name: string, description: string, key: "leaveOut" | "leaveOffMap"): void => {
      const save = debounce((text: string) => plugin.change({ [key]: foldersFrom(text) }), TYPING_MS, true);
      new Setting(el)
        .setName(name)
        .setDesc(description)
        .addTextArea((area) => {
          area.setPlaceholder("One folder per line").setValue(settings[key].join("\n")).onChange(save);
          area.inputEl.rows = 3;
          area.inputEl.addEventListener("blur", () => save.run());
        });
    };
    folders("Folders to leave out", "Notes in these folders are never suggested. One folder per line.", "leaveOut");
    folders("Folders to leave off the map", "Notes in these folders are suggested, but not on the map. One folder per line.", "leaveOffMap");

    new Setting(el).setName("Index").setHeading();
    if (Platform.isMobile) {
      new Setting(el).setName("This device reads the index").setDesc("Your computer makes the index, and sync brings it here.");
    } else {
      new Setting(el)
        .setName("This computer keeps the index up to date")
        .setDesc("It reads all notes and computes what changed. One computer has to do this. Phones and tablets only read the index.")
        .addToggle((toggle) =>
          toggle.setValue(plugin.keepsIndex()).onChange((value) => {
            plugin.setKeepsIndex(value);
            this.display();
          }),
        );
    }
    if (!plugin.keepsIndex()) {
      new Setting(el)
        .setName("Work out changed notes on this device")
        .setDesc(
          "Notes that change here are found by their new text about half a minute later, also when your computer has not seen them yet. " +
            "It works only while Obsidian is in front, for three minutes within an hour at most, and stops for a day when Obsidian ends during the work. It writes nothing into your vault.",
        )
        .addToggle((toggle) =>
          toggle.setValue(plugin.worksOut()).onChange((value) => {
            plugin.setWorksOut(value);
            tell();
          }),
        );
    }
    const index = new Setting(el).setName("Notes in the index");
    const map = new Setting(el).setName("Map");
    if (plugin.keepsIndex()) {
      index.addButton((button) => button.setButtonText("Check all notes").onClick(() => void core.update()));
      map.addButton((button) => button.setButtonText("Make again").onClick(() => void core.updateMap()));
    }

    new Setting(el).setName("AI agents").setHeading();
    const agents = new Setting(el)
      .setName("Search by meaning for agents")
      .addToggle((toggle) => toggle.setValue(settings.agents).onChange((value) => plugin.change({ agents: value })));

    const tell = (): void => {
      const { status, madeOn } = core;
      const work = { none: "", reading: "Reading notes", computing: "Computing", map: "Making the map" }[status.work];
      const progress = status.total > 0 ? ` ${status.done.toLocaleString("en")} of ${status.total.toLocaleString("en")}` : "";
      const own = plugin.keepsIndex() ? "" : describeOwn(core.own.count, core.waiting, core.own.reason);
      index.setDesc([`${plural(core.index.size, "note", "notes")}.`, own, work && `${work}${progress}…`, status.problem && `Last attempt failed: ${status.problem}`].filter(Boolean).join(" "));
      map.setDesc(madeOn ? `${plural(core.map()?.notes.length ?? 0, "note", "notes")}, made on ${madeOn.toLocaleDateString("en", { dateStyle: "long" })}.` : "There is no map yet.");
      agents.setDesc(
        "Adds the tools semantic_search and find_related_notes to the server of the plugin Local Vault MCP. Its access rules decide which notes agents see. " + plugin.agentState(),
      );
    };
    const stops = [core.progress.on(tell), core.changed.on(tell)];
    this.stop = () => stops.forEach((s) => s());
    tell();
    void core.load().then(tell, () => undefined);
  }

  hide(): void {
    this.stop?.();
    this.stop = undefined;
  }
}
