import { describe, expect, it, vi } from 'vitest';
import {
  ALL_CONTRACT_COMMANDS,
  ALL_CONTRACT_EVENTS,
  createMockApi,
  MOCK_SCENARIOS,
} from './api';
import { APP_NAME } from './brand';
import type { Commands, Events } from './contract';

describe('Prefyre API simulata e copertura completa del contratto', () => {
  it('copre ogni comando ed evento definito in src/lib/contract.ts', () => {
    // Verifica esaustiva a compile-time tramite Record<keyof Commands, true>
    const cmdCoverage: Record<keyof Commands, true> = {
      list_models: true,
      discover_models: true,
      save_manifest: true,
      remove_manifest: true,
      update_settings: true,
      restore_settings: true,
      set_favorite: true,
      get_run_state: true,
      start_model: true,
      stop_model: true,
      list_external_engines: true,
      attach_external: true,
      detach_external: true,
      stop_external: true,
      get_build_info: true,
      get_history: true,
      get_requests: true,
      get_logs: true,
      get_engine_records: true,
      get_expert_map: true,
      run_bench: true,
      list_bench: true,
      list_harnesses: true,
      preview_harness_setup: true,
      apply_harness_setup: true,
      restore_harness: true,
      open_harness: true,
      list_terminals: true,
      terminal_write: true,
      terminal_resize: true,
      terminal_close: true,
      chat_send: true,
      chat_cancel: true,
      get_settings: true,
      save_settings: true,
      pick_folder: true,
      set_visible: true,
    };
    const eventCoverage: Record<keyof Events, true> = {
      'run://state': true,
      'models://changed': true,
      'telemetry://tick': true,
      'log://line': true,
      'request://update': true,
      'bench://progress': true,
      'terminal://data': true,
      'terminal://exit': true,
      'chat://delta': true,
    };
    expect(ALL_CONTRACT_COMMANDS).toHaveLength(Object.keys(cmdCoverage).length);
    expect(ALL_CONTRACT_EVENTS).toHaveLength(Object.keys(eventCoverage).length);
  });

  it('espone esattamente 33 profili di esempio (15 avviabili e 18 con blocchi) senza residui di Plancia', async () => {
    const api = createMockApi('decode-basalt');
    try {
      const models = await api.invoke('list_models');
      expect(models).toHaveLength(33);

      const startable = models.filter((m) => m.startable);
      const blocked = models.filter((m) => !m.startable);
      expect(startable).toHaveLength(15);
      expect(blocked).toHaveLength(18);

      const ids = new Set(models.map((m) => m.manifest.id));
      expect(ids.has('basalt-aurora-turbo')).toBe(true);
      expect(ids.has('basalt-moe128')).toBe(true);
      expect(ids.has('pico')).toBe(true);
      expect(ids.has('fermion-lanterna-esempio')).toBe(true);
      expect(ids.has('ollama-scriba-7b')).toBe(true);
      expect(ids.has('basalt-granito-128k')).toBe(true);
      expect(ids.has('llama-aurora-128k')).toBe(true);

      for (const m of models) {
        expect(m.manifest.name).not.toContain('Plancia');
        expect(m.manifest.description ?? '').not.toContain('Plancia');
        for (const issue of m.issues) {
          expect(issue.message).not.toContain('Plancia');
          expect(issue.fix ?? '').not.toContain('Plancia');
        }
      }

      const modello = models.find((m) => m.manifest.id === 'basalt-cometa');
      expect(modello?.issues[0]?.message).toContain(APP_NAME);
    } finally {
      api.dispose?.();
    }
  });

  it('supporta discovery, salvataggio manifesto e rimozione solo manifesto', async () => {
    const api = createMockApi('decode-basalt');
    try {
      const found = await api.invoke('discover_models');
      expect(found.length).toBeGreaterThanOrEqual(2);
      const first = found[0];
      expect(first.suggestedManifest).not.toBeNull();

      const saved = await api.invoke('save_manifest', { manifest: first.suggestedManifest! });
      expect(saved.manifest.id).toBe(first.suggestedManifest!.id);

      const afterAdd = await api.invoke('list_models');
      expect(afterAdd).toHaveLength(34);

      const remainingDiscovered = await api.invoke('discover_models');
      expect(remainingDiscovered).toHaveLength(found.length - 1);

      await api.invoke('remove_manifest', { id: saved.manifest.id });
      const afterRemove = await api.invoke('list_models');
      expect(afterRemove).toHaveLength(33);
    } finally {
      api.dispose?.();
    }
  });

  it('supporta motore esterno: rilevamento conflitto, aggancio sola lettura, scollegamento e chiusura confermata', async () => {
    const api = createMockApi('external-conflict');
    try {
      const exts = await api.invoke('list_external_engines');
      expect(exts).toHaveLength(1);

      await expect(api.invoke('start_model', { id: 'basalt-aurora-turbo' })).rejects.toMatchObject({
        code: 'port-conflict',
      });

      await api.invoke('attach_external', { pid: exts[0].pid });
      const attached = await api.invoke('get_run_state');
      expect(attached.state).toBe('ready');
      if (attached.state === 'ready') {
        expect(attached.modelId).toBeNull();
        expect(attached.readyAt).toBeNull();
        expect(attached.owned).toBe(false);
      }

      await api.invoke('detach_external');
      expect((await api.invoke('get_run_state')).state).toBe('idle');
      expect(await api.invoke('list_external_engines')).toHaveLength(1);

      await api.invoke('stop_external', { pid: exts[0].pid });
      expect(await api.invoke('list_external_engines')).toHaveLength(0);
    } finally {
      api.dispose?.();
    }
  });

  it('supporta harness diff preview, token validation, apply/restore e terminale byte-safe', async () => {
    const api = createMockApi('decode-basalt');
    try {
      const preview = await api.invoke('preview_harness_setup', {
        harnessId: 'opencode',
        modelId: 'pico',
      });
      expect(preview.files[0].diff).toContain('+  "model": "pico"');

      // Token errato rifiutato
      await expect(
        api.invoke('apply_harness_setup', {
          harnessId: 'opencode',
          modelId: 'pico',
          token: 'stale-token',
        }),
      ).rejects.toMatchObject({ code: 'config-changed' });

      const applied = await api.invoke('apply_harness_setup', {
        harnessId: 'opencode',
        modelId: 'pico',
        token: preview.token,
      });
      expect(applied.configuredForModelId).toBe('pico');

      const restored = await api.invoke('restore_harness', { harnessId: 'opencode' });
      expect(restored.configuredForModelId).toBeNull();

      // Antigravity -> finestra propria -> null
      const winSession = await api.invoke('open_harness', {
        harnessId: 'antigravity',
        cwd: 'C:\\Users\\utente\\progetti\\esempio',
        fullAccess: false,
        cols: 100,
        rows: 30,
      });
      expect(winSession).toBeNull();

      // Claude Code -> terminale integrato con eventi terminal://data e terminal://exit
      const chunks: string[] = [];
      let exited = false;
      const unsubData = await api.listen('terminal://data', (ev) => {
        chunks.push(ev.dataBase64);
      });
      const unsubExit = await api.listen('terminal://exit', () => {
        exited = true;
      });

      const session = await api.invoke('open_harness', {
        harnessId: 'claude-code',
        cwd: 'C:\\Users\\utente\\progetti\\esempio',
        fullAccess: false,
        cols: 100,
        rows: 30,
      });
      expect(session).not.toBeNull();
      await new Promise((r) => setTimeout(r, 80));
      expect(chunks.length).toBeGreaterThan(0);

      await api.invoke('terminal_write', { id: session!.id, data: 'status' });
      await api.invoke('terminal_write', { id: session!.id, data: '\r' });
      await api.invoke('terminal_resize', { id: session!.id, cols: 120, rows: 40 });
      await api.invoke('terminal_close', { id: session!.id });
      expect(exited).toBe(true);

      unsubData();
      unsubExit();
    } finally {
      api.dispose?.();
    }
  });

  it('emette bench://progress durante run_bench e streaming chat://delta con ragionamento e annullamento', { timeout: 15_000 }, async () => {
    const api = createMockApi('decode-basalt');
    try {
      const progressEvents: number[] = [];
      const unsubBench = await api.listen('bench://progress', (ev) => {
        progressEvents.push(ev.progress);
      });
      const res = await api.invoke('run_bench', { id: 'basalt-aurora-turbo' });
      expect(res.modelId).toBe('basalt-aurora-turbo');
      expect(progressEvents.length).toBeGreaterThanOrEqual(3);
      unsubBench();

      let reasoningAcc = '';
      let contentAcc = '';
      let done = false;
      const unsubChat = await api.listen('chat://delta', (d) => {
        if (d.reasoning) reasoningAcc += d.text;
        else contentAcc += d.text;
        if (d.done) done = true;
      });

      await api.invoke('chat_send', {
        chatId: 'c-test',
        messages: [{ role: 'user', content: 'Ciao modello' }],
      });
      await vi.waitFor(() => expect(done).toBe(true), { timeout: 10_000, interval: 20 });
      expect(reasoningAcc.length).toBeGreaterThan(10);
      expect(contentAcc).toContain('Aurora');
      unsubChat();
    } finally {
      api.dispose?.();
    }
  });

  it('copre tutti gli scenari simulati inclusi starting-indeterminate, null-data e set_visible non distruttivo', async () => {
    const api = createMockApi('decode-basalt');
    try {
      for (const sc of MOCK_SCENARIOS) {
        api.setMockScenario?.(sc.id);
        expect(api.getMockScenario?.()).toBe(sc.id);
      }

      api.setMockScenario?.('starting-indeterminate');
      await api.invoke('set_visible', { visible: false });
      const st = await api.invoke('get_run_state');
      expect(st.state).toBe('starting');
      if (st.state === 'starting') {
        expect(st.progress).toBeNull();
      }

      // Basalt: get_engine_records (senza costUsd) e get_expert_map
      api.setMockScenario?.('decode-basalt');
      const rec = await api.invoke('get_engine_records');
      expect(rec).not.toBeNull();
      expect(rec?.totals).not.toBeNull();
      expect('costUsd' in (rec?.totals ?? {})).toBe(false);
      const map = await api.invoke('get_expert_map');
      expect(map).not.toBeNull();
      expect(map?.total).toBe(256);

      // Non-Basalt (Fermion): inference null, expert map null, engine records null
      api.setMockScenario?.('fermion-ready');
      expect(await api.invoke('get_expert_map')).toBeNull();
      expect(await api.invoke('get_engine_records')).toBeNull();
    } finally {
      api.dispose?.();
    }
  });
});
