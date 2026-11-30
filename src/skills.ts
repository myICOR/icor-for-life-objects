import { App, normalizePath } from 'obsidian';

/** AI tools look for skills in `.agents/skills` (Codex, Cursor, Gemini CLI and others) and `.claude/skills` (Claude Code).
 *  Obsidian Sync does not carry dot folders, so the skills live in `09 AI/Skills` (the AI's folder) and this keeps the two copies in
 *  step on every computer. Only files that differ are written; nothing outside the two folders is touched. */
export async function syncSkills(app: App, source: string): Promise<number> {
  const a = app.vault.adapter;
  const src = normalizePath(source);
  if (!(await a.exists(src))) return 0;
  const files: string[] = [];
  const walk = async (dir: string) => {
    const l = await a.list(dir);
    files.push(...l.files.filter((p) => !p.endsWith('.DS_Store')));
    for (const d of l.folders) await walk(d);
  };
  await walk(src);
  let written = 0;
  for (const target of ['.agents/skills', '.claude/skills']) {
    for (const p of files) {
      const rel = p.slice(src.length + 1);
      const to = `${target}/${rel}`;
      const text = await a.read(p);
      if ((await a.exists(to)) && (await a.read(to)) === text) continue;
      const dir = to.split('/').slice(0, -1);
      for (let i = 1; i <= dir.length; i++) {
        const d = dir.slice(0, i).join('/');
        if (!(await a.exists(d))) await a.mkdir(d);
      }
      await a.write(to, text);
      written++;
    }
  }
  return written;
}
