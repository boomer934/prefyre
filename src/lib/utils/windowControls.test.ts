import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestWindowClose } from './windowControls';

const win = {
  close: vi.fn(async () => {}),
  destroy: vi.fn(async () => {}),
};

vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => win }));

describe('requestWindowClose', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('in Tauri chiama close(), mai destroy()', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    await expect(requestWindowClose()).resolves.toBe('tauri');
    expect(win.close).toHaveBeenCalledTimes(1);
    expect(win.destroy).not.toHaveBeenCalled();
  });

  it('nel browser restituisce web senza toccare la finestra', async () => {
    vi.stubGlobal('window', {});
    await expect(requestWindowClose()).resolves.toBe('web');
    expect(win.close).not.toHaveBeenCalled();
    expect(win.destroy).not.toHaveBeenCalled();
  });
});
