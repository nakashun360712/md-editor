// モーダル・トーストなどの共通 UI。window.alert / confirm / prompt は使わない。

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function modalRoot() {
  let root = document.getElementById('modal-root');
  if (!root) {
    root = h('div');
    root.id = 'modal-root';
    document.body.appendChild(root);
  }
  return root;
}

/**
 * 低レベルのモーダル。build(box, close) でボックスの中身を組み立て、close(value) で閉じる。
 * dismissable が true なら Esc / 背景タップで null を返して閉じる。
 */
function openModal({ title, dismissable = true, build }) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const overlay = h('div', 'modal-overlay');
    const box = h('div', 'modal');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    if (title) box.appendChild(h('h2', 'modal-title', title));

    const close = (value) => {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      if (prevFocus && prevFocus.focus) {
        try {
          prevFocus.focus({ preventScroll: true });
        } catch {
          /* 無視 */
        }
      }
      resolve(value);
    };
    const onKey = (e) => {
      if (e.key === 'Escape' && dismissable) {
        e.preventDefault();
        e.stopPropagation();
        close(null);
      }
    };
    document.addEventListener('keydown', onKey, true);
    overlay.addEventListener('mousedown', (e) => {
      if (e.target === overlay && dismissable) close(null);
    });

    build(box, close);
    overlay.appendChild(box);
    modalRoot().appendChild(overlay);
    const first = box.querySelector('[data-autofocus]') || box.querySelector('button');
    if (first) first.focus({ preventScroll: true });
  });
}

function buttonRow(buttons, close) {
  const row = h('div', 'modal-actions');
  for (const b of buttons) {
    const btn = h('button', `btn ${b.variant || ''}`, b.label);
    btn.type = 'button';
    if (b.autofocus) btn.dataset.autofocus = '1';
    btn.addEventListener('click', () => close(b.value));
    row.appendChild(btn);
  }
  return row;
}

/** 確認モーダル。true / false を返す */
export async function confirmDialog({ title, message, okLabel = 'OK', cancelLabel = 'キャンセル', danger = false }) {
  const r = await openModal({
    title,
    build(box, close) {
      if (message) box.appendChild(h('p', 'modal-message', message));
      box.appendChild(
        buttonRow(
          [
            { label: cancelLabel, value: false },
            { label: okLabel, value: true, variant: danger ? 'danger' : 'primary', autofocus: true },
          ],
          close,
        ),
      );
    },
  });
  return r === true;
}

/** 文字列入力モーダル。キャンセルなら null。validate(value) はエラー文字列か null/undefined を返す（async 可） */
export function promptText({ title, label, value = '', okLabel = 'OK', placeholder = '', validate }) {
  return openModal({
    title,
    build(box, close) {
      const form = h('form', 'modal-form');
      if (label) form.appendChild(h('label', 'modal-label', label));
      const input = h('input', 'modal-input');
      input.type = 'text';
      input.value = value;
      input.placeholder = placeholder;
      input.dataset.autofocus = '1';
      input.autocapitalize = 'off';
      input.autocomplete = 'off';
      input.spellcheck = false;
      form.appendChild(input);
      const error = h('p', 'modal-error');
      form.appendChild(error);
      const cancel = h('button', 'btn', 'キャンセル');
      cancel.type = 'button';
      cancel.addEventListener('click', () => close(null));
      const ok = h('button', 'btn primary', okLabel);
      ok.type = 'submit';
      const row = h('div', 'modal-actions');
      row.append(cancel, ok);
      form.appendChild(row);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const v = input.value.trim();
        if (!v) {
          error.textContent = '入力してください';
          return;
        }
        if (validate) {
          ok.disabled = true;
          let msg = null;
          try {
            msg = await validate(v);
          } catch (err) {
            msg = err.message || 'エラーが発生しました';
          }
          ok.disabled = false;
          if (msg) {
            error.textContent = msg;
            return;
          }
        }
        close(v);
      });
      box.appendChild(form);
      setTimeout(() => {
        input.focus({ preventScroll: true });
        input.select();
      }, 0);
    },
  });
}

/**
 * 複数の文字列入力を持つフォームモーダル。空欄も許す。キャンセルなら null、OK なら {key: 入力値(trim済み)}。
 * fields: [{key, label, value, placeholder}]
 */
export function formDialog({ title, message, fields, okLabel = '保存' }) {
  return openModal({
    title,
    build(box, close) {
      if (message) box.appendChild(h('p', 'modal-message', message));
      const form = h('form', 'modal-form');
      const inputs = {};
      fields.forEach((f, i) => {
        form.appendChild(h('label', 'modal-label', f.label));
        const input = h('input', 'modal-input');
        input.type = 'text';
        input.value = f.value || '';
        input.placeholder = f.placeholder || '';
        input.autocapitalize = 'off';
        input.autocomplete = 'off';
        input.spellcheck = false;
        if (i === 0) input.dataset.autofocus = '1';
        input.style.marginBottom = '10px';
        form.appendChild(input);
        inputs[f.key] = input;
      });
      const cancel = h('button', 'btn', 'キャンセル');
      cancel.type = 'button';
      cancel.addEventListener('click', () => close(null));
      const ok = h('button', 'btn primary', okLabel);
      ok.type = 'submit';
      const row = h('div', 'modal-actions');
      row.append(cancel, ok);
      form.appendChild(row);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const out = {};
        for (const f of fields) out[f.key] = inputs[f.key].value.trim();
        close(out);
      });
      box.appendChild(form);
    },
  });
}

/** 選択肢モーダル（アクションシート）。選ばれた choice.value を返す。キャンセルなら null */
export function choiceDialog({ title, message, choices, cancelLabel = 'キャンセル', dismissable = true }) {
  return openModal({
    title,
    dismissable,
    build(box, close) {
      if (message) box.appendChild(h('p', 'modal-message', message));
      const list = h('div', 'modal-choices');
      for (const c of choices) {
        const btn = h('button', `btn block ${c.variant || ''}`, c.label);
        btn.type = 'button';
        btn.addEventListener('click', () => close(c.value));
        list.appendChild(btn);
      }
      box.appendChild(list);
      if (cancelLabel) {
        const cancel = h('button', 'btn block', cancelLabel);
        cancel.type = 'button';
        cancel.addEventListener('click', () => close(null));
        box.appendChild(cancel);
      }
    },
  });
}

/** 情報だけを出すモーダル（OK ボタン1つ） */
export function messageDialog({ title, message }) {
  return openModal({
    title,
    build(box, close) {
      box.appendChild(h('p', 'modal-message', message));
      box.appendChild(buttonRow([{ label: 'OK', value: true, variant: 'primary', autofocus: true }], close));
    },
  });
}

/**
 * フォルダ選択モーダル。マイドライブから階層をたどって選ぶ。
 * @returns {Promise<{id: string, name: string} | null>}
 */
export function pickFolderDialog(drive, { title = 'ルートフォルダを選択' } = {}) {
  return openModal({
    title,
    build(box, close) {
      const crumb = h('p', 'picker-path');
      const list = h('div', 'picker-list');
      const status = h('p', 'modal-error');
      box.append(crumb, list, status);
      const stack = [];

      const up = h('button', 'btn', '上へ');
      up.type = 'button';
      const cancel = h('button', 'btn', 'キャンセル');
      cancel.type = 'button';
      const choose = h('button', 'btn primary', 'このフォルダを選択');
      choose.type = 'button';
      const row = h('div', 'modal-actions');
      row.append(up, cancel, choose);
      box.appendChild(row);

      async function show() {
        const cur = stack[stack.length - 1];
        crumb.textContent = stack.map((s) => s.name).join(' / ');
        up.disabled = stack.length <= 1;
        choose.disabled = true;
        list.replaceChildren(h('p', 'muted', '読み込み中…'));
        status.textContent = '';
        try {
          const children = (await drive.listChildren(cur.id)).filter(
            (c) => c.mimeType === 'application/vnd.google-apps.folder' && !c.name.startsWith('.'),
          );
          list.replaceChildren();
          if (!children.length) list.appendChild(h('p', 'muted', 'サブフォルダはありません'));
          for (const c of children) {
            const b = h('button', 'picker-item', `📁 ${c.name}`);
            b.type = 'button';
            b.addEventListener('click', () => {
              stack.push({ id: c.id, name: c.name });
              show();
            });
            list.appendChild(b);
          }
          choose.disabled = false;
        } catch (e) {
          list.replaceChildren();
          status.textContent = `読み込みに失敗しました: ${e.message}`;
        }
      }

      up.addEventListener('click', () => {
        if (stack.length > 1) {
          stack.pop();
          show();
        }
      });
      cancel.addEventListener('click', () => close(null));
      choose.addEventListener('click', () => {
        const cur = stack[stack.length - 1];
        close({ id: cur.id, name: cur.name });
      });

      drive
        .getRootFolder()
        .then((r) => {
          stack.push({ id: r.id, name: r.name || 'マイドライブ' });
          show();
        })
        .catch((e) => {
          status.textContent = `読み込みに失敗しました: ${e.message}`;
        });
    },
  });
}

let toastTimer = null;

/** 画面下部に一時的なメッセージを出す */
export function toast(message, { error = false, duration = 3500 } = {}) {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.toggle('error', error);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), duration);
}

/** 出ているトーストをすぐに消す */
export function hideToast() {
  clearTimeout(toastTimer);
  const el = document.getElementById('toast');
  if (el) el.classList.remove('show');
}
