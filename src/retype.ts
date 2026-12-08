import { App, Modal, Notice, TFile } from 'obsidian';
import { changeType, targetFolder } from './apply-type';
import type ObjectsPlugin from './main';
import { fieldLabel, noun, pickerFor, typeChange } from './core';
import { openDraftPicker } from './pickers';
import { actionBar, button, inkRoot } from './ui';

/** What changing a note's type does, said before it happens. Nothing is deleted: fields the new type does not know stay
 *  in the note, so changing it back loses nothing. Enter changes it, Esc keeps it as it is. */
export class ChangeTypeModal extends Modal {
  private changing = false;
  /** values picked here for the fields the note gains (one of a list), written with the change */
  private values: Record<string, unknown> = {};
  /** `kept` runs when the person keeps the note as it is (Esc, Keep it): the guard on raw edits puts the old type back. */
  constructor(app: App, private plugin: ObjectsPlugin, private file: TFile, private to: string, private done: () => void, private kept?: () => void) { super(app); }

  override onOpen() {
    const store = this.plugin.store, s = store.schema, spec = s.types[this.to];
    if (!spec) { this.close(); return; }
    const from = store.typeOf(this.file);
    const what = noun(this.to, spec.label);
    this.modalEl.addClass('ico-modal');
    inkRoot(this.modalEl);
    this.setTitle(`${from ? 'Change' : 'Make'} “${this.file.basename}” ${from ? 'to' : ''} ${/^[aeiou]/i.test(what) ? 'an' : 'a'} ${what}`.replace(/\s+/g, ' '));
    const fm = this.app.metadataCache.getFileCache(this.file)?.frontmatter ?? {};
    const plan = typeChange(s, this.to, Object.keys(fm));
    const dest = targetFolder(this.plugin, this.file, this.to);
    const list = this.contentEl.createEl('ul', { cls: 'ico-modal__desc ico-retype' });
    list.createEl('li', { text: dest ? `It moves to ${dest}.` : 'It stays where it is.' });
    if (plan.add.length) list.createEl('li', { text: `It gains ${plan.add.map((a) => a.field.replace(/_/g, ' ')).join(', ')} (empty, for you to fill).` });
    if (plan.keep.length) list.createEl('li', { text: `It keeps ${plan.keep.map((f) => f.replace(/_/g, ' ')).join(', ')}: ${spec.label} has no such field, but nothing is deleted, and changing back restores it all.` });
    list.createEl('li', { text: 'Links to it keep working: Obsidian updates them when it moves.' });
    // the fields it gains that are one of a list: pick them now, with the same picker as in Properties (optional)
    const lists = this.plugin.options.optionPickers ? plan.add.map((a) => a.field).filter((f) => pickerFor(s, this.to, f, '')?.kind === 'choice') : [];
    for (const f of lists) {
      const row = this.contentEl.createDiv({ cls: 'ico-field-row ico-field-row--inline' });
      row.createDiv({ cls: 'ico-field-row__label', text: fieldLabel(f) });
      const b = button(row, '', { small: true, cls: 'ico-pick-btn' });
      const show = () => { const v = this.values[f]; b.setText(typeof v === 'string' && v ? v : 'Choose…'); b.toggleClass('is-empty', !v); };
      show();
      b.addEventListener('click', () => {
        openDraftPicker(this.plugin, this.to, f, this.values[f] ?? '', b.getBoundingClientRect(), (next) => {
          this.values[f] = next(this.values[f] ?? '');
          show();
          return Promise.resolve();
        });
      });
    }
    this.scope.register([], 'Enter', () => { void this.go(); return false; });
    const foot = actionBar(this.contentEl, [[['esc'], 'keep']]);
    button(foot, 'Keep it').addEventListener('click', () => this.close());
    button(foot, `Make it ${/^[aeiou]/i.test(what) ? 'an' : 'a'} ${what}`, { kind: 'primary', keys: ['↵'] }).addEventListener('click', () => { void this.go(); });
  }

  private async go() {
    this.changing = true;
    this.close();
    try { await changeType(this.plugin, this.file, this.to, this.values); this.done(); }
    catch (e) { new Notice(`The type could not be changed: ${(e as Error).message}`); }
  }

  override onClose() {
    this.contentEl.empty();
    if (!this.changing) this.kept?.();
  }
}

export { changeType, targetFolder } from './apply-type';
