/*
 * 園児情報入力画面（管理者）
 * 典拠：図/画面詳細図.md「園児情報入力画面／園児情報確認画面（管理者）」(7-2)
 *
 * 登録・編集は入力→確認→確定の3段階とする。園児マスターの誤りは全機能へ波及するため。
 * 生年月日は月齢の算出の根拠であり、後から直すと過去の記録の月齢表示が変わる。
 * アレルギー・既往歴は要配慮個人情報として扱う。
 */
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAsync } from '../../hooks';
import { useSession } from '../../session';
import { api, selectableClasses } from '../../api/client';
import { Loading, ErrorBox, Field, Alert, Radios } from '../../components/ui';
import { SEX, PHOTO_CONSENT } from '../../api/codes';
import { charsLeft, clipChars, today } from '../../api/util';
import type { Sex, PhotoConsentLevel } from '../../api/types';
import type { ChildInput } from '../../api/client';
import { MSG } from '../../messages';
import { BackIcon, AddIcon, CloseIcon, ForwardIcon } from '../../components/icons';
import ChildGuardiansSection from './ChildGuardiansSection';

// 体温として入力しうる範囲（基本設計書「入力項目の制約値」(4-9)）
const TEMPERATURE_MIN = 30.0;
const TEMPERATURE_MAX = 43.0;

export default function ChildInputScreen() {
  const { user } = useSession();
  const { childId } = useParams();
  const navigate = useNavigate();
  const mode: 'create' | 'edit' = childId ? 'edit' : 'create';
  const classesForUser = selectableClasses(user!);

  const existing = useAsync(async () => (childId ? api.getChild(user!, childId) : null), [childId]);
  const existingAllergies = useAsync(async () => (childId ? api.allergiesOf(user!, childId) : []), [childId]);
  const existingHistories = useAsync(async () => (childId ? api.medicalHistoriesOf(user!, childId) : []), [childId]);
  const existingClass = useAsync(async () => (childId ? api.classOf(user!, childId) : null), [childId]);

  // 確認画面から戻ってきたときは、入力していた内容を引き継ぐ。戻るたびに打ち直させない（GitHub Issue #120）
  const restored = (useLocation().state as { form?: ChildInput } | null)?.form;
  const [form, setForm] = useState<ChildInput>(restored ?? {
    child_id: '', child_name: '', child_name_kana: '', nickname: '', birth_date: '',
    // 写真の利用同意の初期値は最も狭い段階（園内記録のみ）。同意を確かめる前に保護者へ写真が出ないようにする
    // （図/画面詳細図 (7-2) 項目14、基本設計書「園児情報の登録・編集」(4-4)）
    sex: '1', normal_temperature: null, photo_consent_level: '1',
    class_id: classesForUser[0]?.class_id ?? 1,
    allergies: [], medical_histories: [],
  });
  // 誤りはまとめて示す。1つ直すたびに次の誤りが出る作りにしない（GitHub Issue #121）
  const [errors, setErrors] = useState<string[]>([]);
  // 未入力の項目（入力欄を誤りの色にする。文は項目によらず「入力が必要な項目が未入力です。」の1つ）
  const [missing, setMissing] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  // 想定の範囲の外の平熱を、確かめたうえで進めるための控え。範囲の外でも入力は妨げない
  // （基本設計書「入力項目の制約値」(4-9)）
  const [temperatureAcknowledged, setTemperatureAcknowledged] = useState<number | null>(null);

  // 新規登録では、使われている番号の次を園児IDに入れておく。採番を人に探させない
  const allChildren = useAsync(async () => (mode === 'create' ? api.listChildren(user!) : []), [mode]);
  useEffect(() => {
    if (mode !== 'create' || restored || !allChildren.data) return;
    const max = allChildren.data.reduce((m, c) => {
      const hit = /^C(\d+)$/.exec(c.child_id);
      return hit ? Math.max(m, Number(hit[1])) : m;
    }, 0);
    setForm((f) => (f.child_id ? f : { ...f, child_id: `C${String(max + 1).padStart(3, '0')}` }));
  }, [allChildren.data]);

  useEffect(() => {
    const c = existing.data;
    if (!c || restored) return;
    setForm({
      child_id: c.child_id, child_name: c.child_name, child_name_kana: c.child_name_kana, nickname: c.nickname ?? '',
      birth_date: c.birth_date, sex: c.sex, normal_temperature: c.normal_temperature,
      photo_consent_level: c.photo_consent_level,
      class_id: existingClass.data ?? classesForUser[0]?.class_id ?? 1,
      allergies: (existingAllergies.data ?? []).map((a) => ({
        target_food: a.target_food, symptom: a.symptom, response: a.response,
      })),
      medical_histories: (existingHistories.data ?? []).map((m) => m.content),
    });
  }, [existing.data?.child_id, existingClass.data, existingAllergies.data, existingHistories.data]);

  const set = <K extends keyof ChildInput>(k: K, v: ChildInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  const temperatureOutOfRange = form.normal_temperature != null
    && (form.normal_temperature < TEMPERATURE_MIN || form.normal_temperature > TEMPERATURE_MAX);

  const next = async () => {
    const found: string[] = [];
    // 必須項目の欠落は、どの項目でも同じ文を1つだけ示す（基本設計書「メッセージ一覧」(4-12)「必須項目の欠落」）
    const empty = [
      !form.child_id.trim() && 'child_id', !form.child_name.trim() && 'child_name',
      !form.child_name_kana.trim() && 'child_name_kana', !form.birth_date && 'birth_date',
    ].filter((k): k is string => !!k);
    setMissing(empty);
    if (empty.length > 0) found.push(MSG.inputRequired);
    if (form.child_name_kana.trim() && !/^[ぁ-ゖー 　]*$/.test(form.child_name_kana)) found.push('よみは、ひらがなで入力してください');
    if (form.birth_date && form.birth_date > today()) found.push(MSG.birthFuture);
    form.allergies.forEach((a) => {
      if (a.target_food.trim() && (!a.symptom.trim() || !a.response.trim())) {
        found.push(`アレルギー「${a.target_food.trim()}」の症状と対応を入力してください`);
      }
    });

    // 園児IDの重複は、確認画面へ進む前に知らせる（GitHub Issue #121）
    if (mode === 'create' && form.child_id.trim()) {
      setBusy(true);
      try {
        if (await api.childIdExists(user!, form.child_id)) found.push('その園児IDはすでに使われています');
      } catch (e) {
        found.push((e as Error).message);
      } finally { setBusy(false); }
    }

    setErrors(found);
    if (found.length > 0) return;

    // 範囲の外の平熱は、いちど確かめてもらってから進める。同じ値でもう一度押すと進む
    if (temperatureOutOfRange && temperatureAcknowledged !== form.normal_temperature) {
      setTemperatureAcknowledged(form.normal_temperature);
      return;
    }
    navigate('/staff/children/confirm', { state: { form, mode, before: existing.data } });
  };

  const askingTemperature = temperatureOutOfRange && temperatureAcknowledged === form.normal_temperature;

  if (existing.loading) return <Loading />;
  if (existing.error) return <ErrorBox text={existing.error} />;

  return (
    <div className="adm adm-narrow adm-form">
      <div className="page-head">
        <Link className="btn btn-quiet btn-sm" to="/staff/children"><BackIcon />園児一覧へ</Link>
        <h1>園児情報の{mode === 'create' ? '登録' : '編集'}</h1>
      </div>

      {errors.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <Alert>
            {errors.length === 1 ? errors[0] : (
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {errors.map((e) => <li key={e}>{e}</li>)}
              </ul>
            )}
          </Alert>
        </div>
      )}
      {askingTemperature && (
        <div style={{ marginBottom: 16 }}>
          <Alert>
            平熱 {form.normal_temperature} ℃ は、想定の範囲（{TEMPERATURE_MIN.toFixed(1)}〜{TEMPERATURE_MAX.toFixed(1)}℃）の外です。
            値を確かめてください。正しければ、もう一度「確認へ進む」を押してください。
          </Alert>
        </div>
      )}

      <section className="card">
        <div className="stack">
          <Field label="園児ID" required>
            <input type="text" value={form.child_id} disabled={mode === 'edit'} aria-invalid={missing.includes('child_id') || undefined}
              onChange={(e) => set('child_id', e.target.value)} />
          </Field>
          {mode === 'create' && (
            <div className="muted">使われている番号の次を入れてあります。園で決めた番号があれば書き換えてください。</div>
          )}
          <Field label="氏名" required>
            <input type="text" value={form.child_name} aria-invalid={missing.includes('child_name') || undefined} onChange={(e) => set('child_name', clipChars(e.target.value, 50))} />
          </Field>
          {/*
            残りの文字数を入力欄に示す。数え方は符号位置（基本設計書「入力項目の制約値」(4-9)。GitHub Issue #310）。
            Field の子を入力欄1つにしておくと、ラベルと入力欄が結び付く（components/ui.tsx）ので、外に置く
          */}
          <div className="muted">残り {charsLeft(form.child_name, 50)} 文字</div>
          <Field label="よみ" required>
            <input type="text" value={form.child_name_kana} placeholder="ひらがなで入力" aria-invalid={missing.includes('child_name_kana') || undefined}
              onChange={(e) => set('child_name_kana', clipChars(e.target.value, 50))} />
          </Field>
          <div className="muted">残り {charsLeft(form.child_name_kana, 50)} 文字</div>
          <Field label="呼び名">
            <input type="text" value={form.nickname ?? ''}
              onChange={(e) => set('nickname', clipChars(e.target.value, 20))} />
            <div className="muted">残り {charsLeft(form.nickname ?? '', 20)} 文字</div>
            <div className="muted">連絡帳やメモでふだん呼んでいる名前（例：たっくん、ゆいちゃん）。ほかのお子さんの名前の注意と、AI へ送る前の置き換えに使います。</div>
          </Field>
          <Field label="生年月日" required>
            <input type="date" value={form.birth_date} max={today()} aria-invalid={missing.includes('birth_date') || undefined}
              onChange={(e) => set('birth_date', e.target.value)} />
          </Field>
          <Field label="性別" required>
            <Radios name="sex" value={form.sex}
              options={(Object.keys(SEX) as Sex[]).map((k) => ({ value: k, label: SEX[k] }))}
              onChange={(v) => set('sex', v)} />
          </Field>
          <div className="muted">
            性別は成長曲線の参照と帳票にのみ用います。未回答を選ぶと、成長グラフの基準値の帯を表示しません。
            {/* 基本設計書「園児（m_child）」(5-3)「成長曲線の参照と帳票にのみ用いる」、
                「成長曲線基準値（m_growth_standard）」(5-7)「未回答に対応する基準値は持たない」 */}
          </div>
          <Field label="クラス" required>
            <select value={form.class_id} onChange={(e) => set('class_id', Number(e.target.value))}>
              {classesForUser.map((c) => <option key={c.class_id} value={c.class_id}>{c.class_name}</option>)}
            </select>
          </Field>
          <Field label="平熱">
            <div className="row">
              <input type="number" step="0.1" style={{ maxWidth: 130 }} aria-label="平熱（℃）"
                value={form.normal_temperature ?? ''}
                onChange={(e) => set('normal_temperature', e.target.value ? Number(e.target.value) : null)} />
              <span>℃</span>
              <span className="muted">午睡チェックで並べて表示します</span>
            </div>
          </Field>
          <Field label="写真の利用同意" required>
            <select value={form.photo_consent_level}
              onChange={(e) => set('photo_consent_level', e.target.value as PhotoConsentLevel)}>
              {Object.entries(PHOTO_CONSENT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
        </div>
      </section>

      {/* アレルギー・既往歴は要配慮個人情報として扱う（画面詳細図 7-2） */}
      <section className="card">
        <h2>アレルギー</h2>
        <div className="muted" style={{ marginBottom: 8 }}>
          要配慮個人情報です。参照できる範囲は権限で絞られます。
          対象・症状・対応の3つを揃えて入力してください。配膳の場で使う一覧にそのまま載ります。
        </div>
        <div className="stack">
          {form.allergies.map((a, i) => (
            <div className="row adm-entry" key={i}>
              <Field label="対象" style={{ flex: 1 }}>
                <input type="text" value={a.target_food} placeholder="卵"
                  onChange={(e) => set('allergies', form.allergies.map((x, j) => j === i ? { ...x, target_food: e.target.value } : x))} />
              </Field>
              <Field label="症状" style={{ flex: 1 }}>
                <input type="text" value={a.symptom} placeholder="発疹"
                  onChange={(e) => set('allergies', form.allergies.map((x, j) => j === i ? { ...x, symptom: e.target.value } : x))} />
              </Field>
              <Field label="対応" style={{ flex: 2 }}>
                <input type="text" value={a.response} placeholder="除去食"
                  onChange={(e) => set('allergies', form.allergies.map((x, j) => j === i ? { ...x, response: e.target.value } : x))} />
              </Field>
              <button className="btn-sm btn-quiet" onClick={() => set('allergies', form.allergies.filter((_, j) => j !== i))}>削除</button>
            </div>
          ))}
          <button onClick={() => set('allergies', [...form.allergies, { target_food: '', symptom: '', response: '' }])}>
            <AddIcon />アレルギーを追加
          </button>
        </div>
      </section>

      <section className="card">
        <h2>既往歴</h2>
        <div className="stack">
          {form.medical_histories.map((m, i) => (
            <div className="row adm-entry-line" key={i}>
              <input type="text" value={m} style={{ flex: 1 }}
                onChange={(e) => set('medical_histories', form.medical_histories.map((x, j) => j === i ? e.target.value : x))} />
              <button className="btn-sm btn-quiet" onClick={() => set('medical_histories', form.medical_histories.filter((_, j) => j !== i))}>削除</button>
            </div>
          ))}
          <button onClick={() => set('medical_histories', [...form.medical_histories, ''])}><AddIcon />既往歴を追加</button>
        </div>
      </section>

      {/* 保護者と緊急連絡先（図/画面詳細図 (7-2) 項目22）。登録のときは、まだ紐づく保護者がいないので出さない */}
      {mode === 'edit' && childId && <ChildGuardiansSection childId={childId} />}

      <div className="row-end adm-form-actions">
        <button onClick={() => navigate('/staff/children')}><CloseIcon />やめる</button>
        <button className="btn-primary" onClick={next} disabled={busy}>確認へ進む<ForwardIcon /></button>
      </div>
    </div>
  );
}
