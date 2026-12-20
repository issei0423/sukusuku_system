// @vitest-environment jsdom
/*
 * サーバに届かないときの帯が、本文といっしょに送られて見えなくなることを防ぐ（GitHub Issue #505。受け入れテスト 01-057・04-056）
 * 典拠：基本設計書「画面基本構成」(3-5) の「つながっているかの表示」（サーバに届かない：画面の上端に、警告色で…。
 *      午睡チェック画面では、サーバに届かない状態を画面の上端に大きく出す）
 *
 * 見えている位置（スクロールした先で上端に出ること）は、受け入れテスト（実ブラウザ）が確かめる。ここでは次の2つを確かめる。
 *  - 帯は、スクロールする本文（.main・.guardian-main）の中でなく、その前（ヘッダのすぐ下）に置いてある
 *  - 帯が出ている間、その高さを --connection-banner-h として文書の根へ渡し、消えたら外す
 *    （ページ全体を送る保護者の PC の幅で、止めた見出し・左の欄の位置と scroll-padding に足す。src/stickyInset.ts）
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, screen, cleanup, act } from '@testing-library/react';
import ConnectionBanner from '../src/components/ConnectionBanner';
import { setReachable } from '../src/api/reachability';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const read = (file: string) => readFileSync(resolve(SRC, file), 'utf8');

describe('帯の置き場所（スクロールする本文の外）', () => {
  it('職員のレイアウトは、帯を本文（<main>）より前、ヘッダの後に置く', () => {
    const src = read('layouts/StaffLayout.tsx');
    const banner = src.indexOf('<ConnectionBanner');
    expect(banner).toBeGreaterThan(src.indexOf('</header>'));
    expect(banner).toBeLessThan(src.indexOf('<main'));
    expect(src.match(/<ConnectionBanner/g)).toHaveLength(1);
  });

  it('保護者のレイアウトは、帯を本文（<main>）より前、ヘッダの後に置く', () => {
    const src = read('layouts/GuardianLayout.tsx');
    const banner = src.indexOf('<ConnectionBanner');
    expect(banner).toBeGreaterThan(src.indexOf('</header>'));
    expect(banner).toBeLessThan(src.indexOf('<main'));
    expect(src.match(/<ConnectionBanner/g)).toHaveLength(1);
  });
});

describe('帯の高さを文書の根へ渡す', () => {
  const root = document.documentElement;
  afterEach(() => {
    cleanup();
    act(() => setReachable(true));
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('出ている間は --connection-banner-h に高さを入れ、消えたら外す', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 64, width: 300, top: 0, left: 0, right: 300, bottom: 64, x: 0, y: 0, toJSON: () => ({}) });
    // 接続を使っている状態にする（使っていないと帯は何も出さない）
    const live = await import('../src/live');
    class FakeES { onopen = null; onmessage = null; onerror = null; readyState = 0; close() {} addEventListener() {} }
    vi.stubGlobal('EventSource', FakeES);
    let stop: () => void = () => {};
    act(() => { stop = live.startLive(); });

    render(<ConnectionBanner audience="staff" large />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(root.style.getPropertyValue('--connection-banner-h')).toBe('');

    act(() => setReachable(false));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(root.style.getPropertyValue('--connection-banner-h')).toBe('64px');

    act(() => setReachable(true));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(root.style.getPropertyValue('--connection-banner-h')).toBe('');
    stop();
  });
});
