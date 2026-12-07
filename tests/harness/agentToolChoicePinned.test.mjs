// Every agent the smoke script or a run tutorial creates with `tool_bindings`
// pins its tool choice (`tool_choice`, or a `step_rules` entry carrying one) or
// is named in FREE_TOOL_CHOICE with the reason it may choose freely. Ollama can
// write a call to any tool it is offered as text (502 TEXT_ENCODED_TOOL_CALL), so
// a free choice on a step that wants no call fails the run at random.
// Run: pnpm run test:harness
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TUTORIALS_DIR = 'packages/website/docs/tutorials';

/** `<file>#<agent name>` → why the agent's tool choice stays free. */
const FREE_TOOL_CHOICE = {
  'tests/smoke-tests.sh#mcp-agent-lister':
    'step 28 reports any failure of its generation as a warning',
  [`${TUTORIALS_DIR}/agent-builtin-tools.md#Notes Agent`]:
    'the update turn needs a call with model-chosen arguments, which the tool_choice shim cannot synthesize',
  [`${TUTORIALS_DIR}/agent-with-pdfs.md#Manuals Agent (Tool-Driven)`]:
    'manuals_search-knowledge requires a model-chosen query, which the tool_choice shim cannot synthesize',
};

/** The CLI-tab bash the tutorials runner replays (`tests/tutorials-tests.sh`). */
const cliTabBash = (markdown) => {
  const out = [];
  let inTab = false;
  let inCode = false;
  for (const line of markdown.split('\n')) {
    if (/value="cli"/.test(line)) {
      inTab = true;
    } else if (inTab && /<\/TabItem>/.test(line)) {
      inTab = false;
    } else if (inTab && line === '```bash') {
      inCode = true;
    } else if (inTab && line === '```') {
      inCode = false;
    } else if (inCode) {
      out.push(line);
    }
  }
  return out.join('\n');
};

/**
 * The quote open at the end of `line`, starting from `quote`. Quoting is state,
 * so an apostrophe inside double quotes opens nothing; a comment ends the scan.
 */
const nextQuote = ({ open, char }) => {
  if (open === "'" || open === '"') return char === open ? null : open;
  return char === "'" || char === '"' ? char : null;
};

const quoteAfter = ({ line, quote }) => {
  let open = quote;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    const startsComment =
      open === null && char === '#' && (i === 0 || /\s/.test(line[i - 1]));
    if (startsComment) return open;
    if (char === '\\' && open !== "'") {
      i += 1;
    } else {
      open = nextQuote({ open, char });
    }
  }
  return open;
};

/** Whole commands: `\` continuations and quoted spans joined. */
const commandsOf = (script) => {
  const commands = [];
  let current = null;
  let quote = null;
  for (const line of script.split('\n')) {
    current = current === null ? line : `${current}\n${line}`;
    quote = quoteAfter({ line, quote });
    if (quote === null && !/\\\s*$/.test(line)) {
      commands.push(current);
      current = null;
    }
  }
  if (current !== null) commands.push(current);
  return commands;
};

const AGENT_WRITE = /\b(create-agent|update-agent|patch-agent)\b(?!-)/;

/** Agents written with bindings whose tool choice is free. */
export const freeToolChoiceAgents = (script) => {
  return commandsOf(script)
    .filter((command) => {
      return AGENT_WRITE.test(command) && /--tool[-_]bindings\b/.test(command);
    })
    .filter((command) => {
      const pinned =
        /--tool[-_]choice\b/.test(command) ||
        /--step[-_]rules\s+'[^']*"tool_choice"/.test(command);
      return !pinned;
    })
    .map((command) => {
      const name = /--name\s+(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(command);
      return name ? (name[1] ?? name[2] ?? name[3]) : '<unnamed>';
    });
};

const ignoredTutorials = new Set(
  readFileSync(`${ROOT}tests/.tutorialsignore`, 'utf8')
    .split('\n')
    .map((line) => {
      return line.trim();
    })
    .filter((line) => {
      return line && !line.startsWith('#');
    })
);

const sources = () => {
  const list = [
    {
      file: 'tests/smoke-tests.sh',
      script: readFileSync(`${ROOT}tests/smoke-tests.sh`, 'utf8'),
    },
  ];
  for (const name of readdirSync(`${ROOT}${TUTORIALS_DIR}`).sort()) {
    if (!name.endsWith('.md') || ignoredTutorials.has(name.slice(0, -3))) {
      continue;
    }
    const file = `${TUTORIALS_DIR}/${name}`;
    list.push({
      file,
      script: cliTabBash(readFileSync(`${ROOT}${file}`, 'utf8')),
    });
  }
  return list;
};

describe('agent tool choice in smoke and tutorials', () => {
  test('finds an unpinned binding and accepts each pin', () => {
    const bound = `naturali-engine create-agent \\\n  --name a \\\n  --tool_bindings '[{"tool_id":"t"}]'`;
    assert.deepEqual(freeToolChoiceAgents(bound), ['a']);
    assert.deepEqual(
      freeToolChoiceAgents(`${bound} \\\n  --tool_choice none`),
      []
    );
    assert.deepEqual(
      freeToolChoiceAgents(
        `${bound} \\\n  --step-rules '[\n  {"step":1,"tool_choice":"none"}\n]'`
      ),
      []
    );
    assert.deepEqual(
      freeToolChoiceAgents(`${bound} \\\n  --step_rules '[{"step":1}]'`),
      ['a']
    );
    assert.deepEqual(
      freeToolChoiceAgents(
        `naturali-engine create-agent \\\n  --instructions "Repeat the user's message." \\\n  --name b \\\n  --tool_bindings '[]'\n${bound}`
      ),
      ['b', 'a']
    );
  });

  test('every free choice is a stated exemption', () => {
    const keysOf = ({ file, script }) => {
      return freeToolChoiceAgents(script).map((name) => {
        return `${file}#${name}`;
      });
    };
    const free = sources().flatMap(keysOf);
    const unstated = free.filter((key) => {
      return !(key in FREE_TOOL_CHOICE);
    });
    assert.deepEqual(
      unstated,
      [],
      'pin tool_choice (none, or a forced tool in TOOL_CHOICE_TOOLS) or add the agent to FREE_TOOL_CHOICE with its reason'
    );
    const stale = Object.keys(FREE_TOOL_CHOICE).filter((key) => {
      return !free.includes(key);
    });
    assert.deepEqual(
      stale,
      [],
      'remove FREE_TOOL_CHOICE entries that no longer match an agent'
    );
  });
});
