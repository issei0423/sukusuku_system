/*
 * 設定画面の「定型文・雛形」の規則（モック。GitHub Issue #302）
 * 典拠：詳細設計書「定型文」(4-10 (4))・「日誌の雛形」(4-10 (5))
 * サーバ側の同じ規則は server/api_settings_phrases_test.go
 */
import { describe, it, expect } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import type { SessionUser } from '../src/api/types';

const admin: SessionUser = {
  account_id: 1, email: 'nishida@hoiku.example.jp', role: '1', display_name: '西田 拓也',
  staff_id: 'S001', guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};
const teacher: SessionUser = {
  account_id: 3, email: 'suzuki@hoiku.example.jp', role: '2', display_name: '鈴木 浩之',
  staff_id: 'S003', guardian_id: null, class_id: 1, class_name: 'さくら組',
  is_temp_password: false, terms_agreed: true,
};
const lastLog = (table: string) => db.operationLogs.find((l) => l.target_table === table && l.function_type === '9');

describe('定型文（POST /api/phrases・/api/phrases/order・DELETE /api/phrases/{id}）', () => {
  it('一般は足せない（管理者だけ）', async () => {
    await expect(api.savePhrase(teacher, { phrase_scope: '1', body: '一般の文' })).rejects.toThrow('この操作は管理者のみが行えます');
    await expect(api.deletePhrase(teacher, 1)).rejects.toThrow('この操作は管理者のみが行えます');
  });

  it('足すと前後の空白を落として末尾に入り、操作ログに 9:1 が残る', async () => {
    const before = await api.contactPhrases(admin, '2');
    const p = await api.savePhrase(admin, { phrase_scope: '2', body: '  きょうもげんきに  ' });
    expect(p.body).toBe('きょうもげんきに');
    const after = await api.contactPhrases(admin, '2');
    expect(after).toHaveLength(before.length + 1);
    expect(after[after.length - 1].phrase_id).toBe(p.phrase_id);
    expect(lastLog('m_phrase')).toMatchObject({ operation_type: '1', target_id: p.phrase_id });
  });

  it('空と、符号位置で101文字は断る。100文字は通る', async () => {
    await expect(api.savePhrase(admin, { phrase_scope: '1', body: '   ' })).rejects.toThrow('定型文を入力してください。');
    await expect(api.savePhrase(admin, { phrase_scope: '1', body: '𠮷'.repeat(101) })).rejects.toThrow('定型文は100文字以内で入力してください。');
    await expect(api.savePhrase(admin, { phrase_scope: '3', body: '𠮷'.repeat(100) })).resolves.toBeTruthy();
  });

  it('直すには読んだ版が要り、古い版は「ほかの管理者が定型文を変えました。…」', async () => {
    const [p] = await api.contactPhrases(admin, '1');
    const fixed = await api.savePhrase(admin, { phrase_id: p.phrase_id, phrase_scope: '1', body: '直した文', updated_at: p.updated_at });
    expect(fixed.body).toBe('直した文');
    expect(fixed.updated_at > p.updated_at).toBe(true);
    await expect(api.savePhrase(admin, { phrase_id: p.phrase_id, phrase_scope: '1', body: '古い版から', updated_at: p.updated_at }))
      .rejects.toThrow('ほかの管理者が定型文を変えました。読み直してから変えてください。');
  });

  it('並べ替えは取り消していない ID を過不足なく送ったときだけ', async () => {
    const list = await api.contactPhrases(admin, '1');
    const reversed = list.map((p) => p.phrase_id).reverse();
    const after = await api.orderPhrases(admin, '1', reversed);
    expect(after.map((p) => p.phrase_id)).toEqual(reversed);
    await expect(api.orderPhrases(admin, '1', reversed.slice(1))).rejects.toThrow('ほかの管理者が定型文を変えました');
  });

  it('消すと候補に出ず、2回目は断る。操作ログに 9:4', async () => {
    const [p] = await api.contactPhrases(admin, '1');
    await api.deletePhrase(admin, p.phrase_id);
    expect((await api.contactPhrases(teacher, '1')).some((x) => x.phrase_id === p.phrase_id)).toBe(false);
    await expect(api.deletePhrase(admin, p.phrase_id)).rejects.toThrow('ほかの管理者が定型文を変えました');
    expect(lastLog('m_phrase')).toMatchObject({ operation_type: '4', target_id: p.phrase_id });
  });
});

describe('日誌の雛形（POST /api/diaries/templates・DELETE /api/diaries/templates/{id}）', () => {
  it('検査・足す・直す・古い版・消す', async () => {
    await expect(api.saveDiaryTemplate(teacher, { record_type: '1', template_name: '名', body: '本文' })).rejects.toThrow('この操作は管理者のみが行えます');
    await expect(api.saveDiaryTemplate(admin, { record_type: '1', template_name: ' ', body: '本文' })).rejects.toThrow('雛形名を入力してください。');
    await expect(api.saveDiaryTemplate(admin, { record_type: '1', template_name: 'あ'.repeat(51), body: '本文' })).rejects.toThrow('雛形名は50文字以内で入力してください。');
    await expect(api.saveDiaryTemplate(admin, { record_type: '1', template_name: '名', body: ' ' })).rejects.toThrow('本文を入力してください');
    await expect(api.saveDiaryTemplate(admin, { record_type: '1', template_name: '名', body: 'あ'.repeat(2001) })).rejects.toThrow('本文は2,000文字以内で入力してください');

    const made = await api.saveDiaryTemplate(admin, { record_type: '1', template_name: '受入の雛形', body: '【きょうのようす】\n' });
    expect((await api.templates()).some((t) => t.diary_template_id === made.diary_template_id)).toBe(true);
    const fixed = await api.saveDiaryTemplate(admin, {
      diary_template_id: made.diary_template_id, record_type: '1', template_name: '直した雛形', body: '本文', updated_at: made.updated_at,
    });
    expect(fixed.template_name).toBe('直した雛形');
    await expect(api.saveDiaryTemplate(admin, {
      diary_template_id: made.diary_template_id, record_type: '1', template_name: '古い版', body: '本文', updated_at: made.updated_at,
    })).rejects.toThrow('ほかの管理者が雛形を変えました。読み直してから変えてください。');

    await api.deleteDiaryTemplate(admin, made.diary_template_id);
    expect((await api.templates()).some((t) => t.diary_template_id === made.diary_template_id)).toBe(false);
    expect(lastLog('m_diary_template')).toMatchObject({ operation_type: '4', target_id: made.diary_template_id });
  });
});
