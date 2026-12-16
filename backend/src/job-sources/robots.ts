interface Rule { allow: boolean; pattern: string }

/** Follows RFC 9309: the most specific group applies, then the longest matching rule, and allow wins a tie. */
export function robotsAllows(robots: string, path: string, agent = 'careerpilot'): boolean {
  const groups = new Map<string, Rule[]>();
  let agents: string[] = [];
  let inRules = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const [field, value] = [m[1].toLowerCase(), m[2].trim()];
    if (field === 'user-agent') {
      if (inRules) agents = [];
      inRules = false;
      agents.push(value.toLowerCase());
      if (!groups.has(value.toLowerCase())) groups.set(value.toLowerCase(), []);
    } else if (field === 'allow' || field === 'disallow') {
      inRules = true;
      if (value) for (const a of agents) groups.get(a)!.push({ allow: field === 'allow', pattern: value });
    }
  }
  const rules = groups.get(agent) ?? groups.get('*') ?? [];
  let best: Rule | null = null;
  for (const r of rules) {
    const re = new RegExp(`^${r.pattern.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$$/, '$')}`);
    if (re.test(path) && (!best || r.pattern.length > best.pattern.length || (r.pattern.length === best.pattern.length && r.allow))) best = r;
  }
  return best?.allow ?? true;
}
