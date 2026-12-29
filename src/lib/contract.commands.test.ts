/**
 * Comandi ed eventi di `src-tauri/src/main.rs` contro `contract.ts`: nomi, argomenti e risultato.
 * I campi dei tipi li controlla `contract.samples.ts` (generato dal core) con `tsc`.
 */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const contract = ts.createSourceFile('contract.ts', read('./contract.ts'), ts.ScriptTarget.Latest, true);

function members(name: string): ts.NodeArray<ts.TypeElement> {
  const found = contract.statements.find(
    (s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === name,
  );
  if (!found) throw new Error(name);
  return found.members;
}

const keyOf = (m: ts.TypeElement) => (m.name as ts.StringLiteral | ts.Identifier).text;
const compact = (text: string) => text.replace(/\s+/g, '').replace(/;}/g, '}');

interface Signature {
  args: string[];
  result: string;
}

function fromContract(): Map<string, Signature> {
  return new Map(
    members('Commands').map((member) => {
      const body = (member as ts.PropertySignature).type as ts.TypeLiteralNode;
      const field = (name: string) =>
        (body.members.find((m) => keyOf(m) === name) as ts.PropertySignature).type!;
      const args = field('args');
      return [
        keyOf(member),
        {
          args: ts.isTypeLiteralNode(args) ? args.members.map(keyOf).sort() : [],
          result: compact(field('result').getText()),
        },
      ];
    }),
  );
}

/** Tipo Rust di ritorno, scritto come lo scriverebbe il contratto. */
function tsType(rust: string): string {
  const type = rust.trim();
  const generic = /^(Result|Vec|Option)<(.*)>$/.exec(type);
  if (generic) {
    const [, kind, inner] = generic;
    if (kind === 'Result') return tsType(inner);
    return kind === 'Vec' ? `${tsType(inner)}[]` : `${tsType(inner)}|null`;
  }
  if (type === '' || type === '()') return 'null';
  return type === 'String' ? 'string' : type;
}

const main = read('../../src-tauri/src/main.rs');

function fromRust(): Map<string, Signature> {
  const commands = new Map<string, Signature>();
  const pattern = /#\[tauri::command[^\]]*\]\s*(?:async\s+)?fn\s+(\w+)\s*\(([^)]*)\)\s*(?:->\s*([^{]+))?\{/g;
  for (const [, name, params, result] of main.matchAll(pattern)) {
    const args = params
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => p.replace(/^mut\s+/, '').split(':').map((part) => part.trim()))
      // iniettati da Tauri, non mandati dall'interfaccia
      .filter(([, type]) => !/^(AppHandle|App<|Live<|State<)/.test(type))
      .map(([arg]) => arg.replace(/_(\w)/g, (_, c: string) => c.toUpperCase()))
      .sort();
    commands.set(name, { args, result: tsType(result ?? '') });
  }
  return commands;
}

describe('core e contratto', () => {
  const wanted = fromContract();
  const found = fromRust();

  it('hanno gli stessi comandi, tutti registrati', () => {
    expect([...found.keys()].sort()).toEqual([...wanted.keys()].sort());
    const handler = /generate_handler!\[([^\]]*)\]/.exec(main)![1];
    const registered = handler.split(',').map((s) => s.trim()).filter(Boolean);
    expect(registered.sort()).toEqual([...wanted.keys()].sort());
  });

  it.each([...wanted])('%s: stessi argomenti e risultato', (name, signature) => {
    expect(found.get(name)).toEqual(signature);
  });

  it('hanno gli stessi eventi', () => {
    const rust = [main, read('../../src-tauri/src/desktop.rs')].join('\n');
    const emitted = new Set([...rust.matchAll(/"([a-z]+:\/\/[a-z]+)"/g)].map((m) => m[1]));
    expect([...emitted].sort()).toEqual(members('Events').map(keyOf).sort());
  });
});
