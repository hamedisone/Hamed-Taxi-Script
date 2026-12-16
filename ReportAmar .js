// ==UserScript==
// @name         پنل آمار آلپارو
// @namespace    https://transportationdepartment.ir/
// @version      1.3.9
// @description  ساخت گزارش فعالیت سوپروایزر از جزئیات گزارش SP
// @match        https://transportationdepartment.ir/divisions/sp/reports/*
// @match        https://bisim.gg/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_openInTab
// ==/UserScript==

(() => {
  'use strict';

  const PANEL_ID = 'alparo-sp-report-panel';
  const POSITION_KEY = 'alparo-sp-report-panel-position-v1';
  const COLLAPSED_KEY = 'alparo-sp-report-panel-collapsed-v1';
  const PENDING_REPORT_KEY = 'alparo-sp-report-bisim-pending-v1';
  const REPORT_RESULT_KEY = 'alparo-sp-report-bisim-result-v1';
  const BISIM_URL = 'https://bisim.gg/channels/68023669737136128/68023669737136130';
  const BISIM_WORKER_PARAM = 'alparo_report_worker';
  const BISIM_WORKER_SESSION_KEY = 'alparo-report-worker-id';
  const BISIM_CHANNEL_PATH = '/channels/68023669737136128/68023669737136130';
  const DETAIL_PATH = /^\/divisions\/sp\/reports\/\d+\/?$/;
  const BISIM_FAST_STYLE_ID = 'alparo-bisim-fast-style';
  let bisimFastPathRequested = false;

  function installBisimFastPath() {
    if (location.origin !== 'https://bisim.gg' || bisimFastPathRequested) return;
    bisimFastPathRequested = true;

    const style = document.createElement('style');
    style.id = BISIM_FAST_STYLE_ID;
    style.textContent = [
      '*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}',
      '::view-transition-group(*),::view-transition-old(*),::view-transition-new(*){animation:none!important;transition:none!important}',
    ].join('');

    const addEarlyConnections = parent => {
      for (const href of ['https://api.bisim.gg', 'https://cdn.bisim.gg']) {
        const link = document.createElement('link');
        link.rel = 'preconnect';
        link.href = href;
        link.crossOrigin = 'anonymous';
        parent.append(link);
      }
    };

    const appendFastPath = () => {
      const parent = document.head || document.documentElement;
      if (!parent) return false;
      addEarlyConnections(parent);
      parent.append(style);
      return true;
    };

    if (!appendFastPath()) {
      const observer = new MutationObserver(() => {
        if (appendFastPath()) observer.disconnect();
      });
      observer.observe(document, { childList: true, subtree: true });
    }
  }

  if (location.origin === 'https://bisim.gg' && new URL(location.href).searchParams.has(BISIM_WORKER_PARAM)) {
    installBisimFastPath();
  }

  let reviewedAt = new Date();
  let observedPath = location.pathname;
  const digitMap = {
    '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
    '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
    '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  };
  let host = null;
  let shadow = null;
  let drag = null;

  const normalizeDigits = value => String(value || '').replace(/[۰-۹٠-٩]/g, digit => digitMap[digit]);
  const normalizeBisimText = value => String(value || '')
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0E\uFE0F\u200D\u20E3]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const cleanText = node => (node?.textContent || '').replace(/\s+/g, ' ').trim();
  const cleanReportText = value => String(value || '').replace(/#/g, '').replace(/\s+/g, ' ').trim();
  const notRecorded = 'تا لحظه بررسی ثبت نشده بود';
  const valueOrNotRecorded = value => {
    const text = cleanReportText(value);
    return !text || text === '-' || text === '—' ? notRecorded : text;
  };

  function isVisible(element) {
    return element.getClientRects().length > 0;
  }

  function findBisimComposer() {
    const editors = Array.from(document.querySelectorAll('textarea, [contenteditable="true"], [role="textbox"]'))
      .filter(element => isVisible(element) && !element.disabled && element.getAttribute('aria-disabled') !== 'true');
    return editors.find(element => {
      const label = element.getAttribute('aria-label') || '';
      return element.id === 'editable-message-text'
        || label.startsWith('پیام به')
        || /^(?:editable-message-text|message-composer)$/i.test(label)
        || isBisimEditMode(element);
    }) || null;
  }

  function isBisimPageReady(editor) {
    return location.origin === 'https://bisim.gg'
      && location.pathname === BISIM_CHANNEL_PATH
      && isVisible(editor);
  }

  function waitForBisimComposerReady(timeoutMs) {
    return new Promise(resolve => {
      let finished = false;
      const observer = new MutationObserver(check);
      const interval = window.setInterval(check, 300);
      const timeout = window.setTimeout(() => finish(null), timeoutMs);

      function finish(editor) {
        if (finished) return;
        finished = true;
        observer.disconnect();
        window.clearInterval(interval);
        window.clearTimeout(timeout);
        resolve(editor);
      }

      function check() {
        const editor = findBisimComposer();
        if (editor && isBisimPageReady(editor)) finish(editor);
      }

      observer.observe(document.documentElement || document, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      check();
    });
  }

  function isBisimEditMode(editor) {
    const label = editor.getAttribute('aria-label') || '';
    if (/\bedit(?:ing)?\b|ویرایش/i.test(label)) return true;
    if (editor.closest('[data-message-id], [data-editing-message], [data-mode="edit"]')) return true;

    let ancestor = editor.parentElement;
    for (let depth = 0; ancestor && depth < 5; depth += 1, ancestor = ancestor.parentElement) {
      const editControl = Array.from(ancestor.querySelectorAll('button, [role="button"]')).some(control =>
        /^(?:cancel edit|save edit|لغو ویرایش|ذخیره تغییرات)$/i.test([
          control.getAttribute('aria-label'),
          control.getAttribute('title'),
          control.textContent,
        ].filter(Boolean).join(' ').trim()),
      );
      if (editControl) return true;
    }
    return false;
  }

  function findBisimSendButton(editor) {
    const selectors = [
      'button[aria-label="ارسال"][title="ارسال"]:not(:disabled)',
      'button[type="submit"]:not(:disabled)',
      '[aria-label*="send" i]:not([aria-disabled="true"])',
      '[aria-label*="ارسال"]:not([aria-disabled="true"])',
      'button[title*="send" i]:not(:disabled)',
      'button[title*="ارسال"]:not(:disabled)',
      '[data-testid*="send" i]:not([aria-disabled="true"])',
      '[role="button"][aria-label*="send" i]:not([aria-disabled="true"])',
      '[role="button"][aria-label*="ارسال"]:not([aria-disabled="true"])',
    ];
    const form = editor.closest('form');
    const roots = [form];
    let ancestor = editor.parentElement;
    for (let depth = 0; ancestor && depth < 6; depth += 1, ancestor = ancestor.parentElement) {
      roots.push(ancestor);
    }
    for (const root of new Set(roots)) {
      if (!root) continue;
      for (const selector of selectors) {
        const button = Array.from(root.querySelectorAll(selector)).find(isVisible);
        if (button) return button;
      }
    }
    return null;
  }

  function waitForBisimSendButton(editor, timeoutMs) {
    return new Promise((resolve, reject) => {
      const find = () => {
        const button = findBisimSendButton(editor);
        return button && button.getAttribute('aria-disabled') !== 'true' && !button.disabled
          ? button
          : null;
      };
      const existing = find();
      if (existing) {
        resolve(existing);
        return;
      }

      const observer = new MutationObserver(() => {
        const button = find();
        if (!button) return;
        window.clearTimeout(timeoutId);
        observer.disconnect();
        resolve(button);
      });
      const timeoutId = window.setTimeout(() => {
        observer.disconnect();
        reject(new Error('دکمهٔ ارسال بی‌سیم پس از واردکردن متن آماده نشد؛ متن در کادر باقی ماند.'));
      }, timeoutMs);
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
      });
    });
  }

  function setBisimResult(id, state, message) {
    return GM_setValue(REPORT_RESULT_KEY, { id, state, message });
  }

  function initializeBisimReceiver() {
    if (location.origin !== 'https://bisim.gg') return false;
    const url = new URL(location.href);
    let workerId = url.searchParams.get(BISIM_WORKER_PARAM);
    try {
      workerId = workerId || sessionStorage.getItem(BISIM_WORKER_SESSION_KEY);
    } catch (error) {
      console.warn('[پنل آمار آلپارو] شناسه تب پس‌زمینه از sessionStorage خوانده نشد:', error);
    }
    if (!workerId) return true;
    try {
      sessionStorage.setItem(BISIM_WORKER_SESSION_KEY, workerId);
    } catch (error) {
      console.warn('[پنل آمار آلپارو] شناسه تب پس‌زمینه در sessionStorage ذخیره نشد؛ ادامه با شناسه URL:', error);
    }

    installBisimFastPath();

    let pendingPayload = null;
    let processing = false;
    let retryTimer = 0;
    let payloadPollTimer = 0;
    let retryPayloadAfterProcess = false;
    let lastStatus = '';
    const attemptedPayloadIds = new Set();
    const receiverStartedAt = Date.now();

    try {
      Promise.resolve(setBisimResult(workerId, 'receiver-ready', 'اسکریپت بی‌سیم فعال است؛ درخواست گزارش را دریافت می‌کنم…'))
        .catch(error => console.error('[پنل آمار آلپارو] handshake بی‌سیم ناموفق بود:', error));
    } catch (error) {
      console.error('[پنل آمار آلپارو] handshake بی‌سیم ناموفق بود:', error);
    }

    function scheduleRetry() {
      window.clearTimeout(retryTimer);
      if (!pendingPayload) return;
      retryTimer = window.setTimeout(processPendingReport, 1800);
    }

    function schedulePayloadPoll(delay = 1000) {
      window.clearTimeout(payloadPollTimer);
      if (pendingPayload || processing || attemptedPayloadIds.has(workerId)
        || Date.now() - receiverStartedAt >= 900_000) return;
      payloadPollTimer = window.setTimeout(pollPendingReport, delay);
    }

    async function pollPendingReport() {
      payloadPollTimer = 0;
      if (pendingPayload || processing || attemptedPayloadIds.has(workerId)) return;
      try {
        const payload = await GM_getValue(PENDING_REPORT_KEY, null);
        if (payload && payload.id === workerId) {
          pendingPayload = payload;
          processPendingReport();
          return;
        }
      } catch (error) {
        console.error('[پنل آمار آلپارو] بررسی درخواست بی‌سیم ناموفق بود:', error);
      }
      schedulePayloadPoll(1000);
    }

    async function publishStatus(payload, state, message) {
      const signature = `${payload.id}:${state}:${message}`;
      if (signature === lastStatus) return;
      lastStatus = signature;
      await setBisimResult(payload.id, state, message);
    }

    function findBisimReportRows(report) {
      const expectedText = normalizeBisimText(report);
      if (!expectedText) return [];
      const messageRows = document.querySelectorAll('.group.relative.select-text');
      const rows = messageRows.length
        ? Array.from(messageRows)
        : Array.from(document.querySelectorAll('[data-message-id]'));
      return rows.filter(row => normalizeBisimText(row.innerText || '').includes(expectedText));
    }

    function isBisimReportMarkedFailed(row) {
      if (/ارسال نشد|failed to send/i.test(row.innerText || '')) return true;
      return Array.from(row.querySelectorAll('button, [role="button"]')).some(button =>
        /^(?:تلاش دوباره|retry)$/i.test([
          button.getAttribute('aria-label'),
          button.getAttribute('title'),
          button.textContent,
        ].filter(Boolean).join(' ').trim()),
      );
    }

    function waitForBisimDelivery(editor, report, previousRowCount, timeoutMs) {
      return new Promise(resolve => {
        let finished = false;
        let stableSince = 0;
        const observer = new MutationObserver(check);
        const interval = window.setInterval(check, 500);
        const timeout = window.setTimeout(() => finish('unknown'), timeoutMs);

        function finish(result) {
          if (finished) return;
          finished = true;
          observer.disconnect();
          window.clearInterval(interval);
          window.clearTimeout(timeout);
          resolve(result);
        }

        function check() {
          const rows = findBisimReportRows(report);
          const row = rows.length > previousRowCount ? rows[rows.length - 1] : null;
          if (!row) {
            stableSince = 0;
            return;
          }
          if (isBisimReportMarkedFailed(row)) {
            finish('failed');
            return;
          }
          if (editor.isConnected && (editor.value || editor.textContent || '').trim()) {
            stableSince = 0;
            return;
          }
          if (!stableSince) stableSince = Date.now();
          if (Date.now() - stableSince >= 2_000) finish('sent');
        }

        observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
        check();
      });
    }

    async function processPendingReport() {
      const payload = pendingPayload;
      if (!payload || processing || payload.id !== workerId || attemptedPayloadIds.has(payload.id)) return;
      processing = true;

      try {
        const latest = await GM_getValue(PENDING_REPORT_KEY, null);
        if (!latest || latest.id !== payload.id) {
          pendingPayload = null;
          retryPayloadAfterProcess = !latest;
          return;
        }
        if (!Number.isFinite(payload.createdAt) || Date.now() - payload.createdAt > 900_000) {
          pendingPayload = null;
          await GM_setValue(PENDING_REPORT_KEY, null);
          await publishStatus(payload, 'failed', 'درخواست ارسال منقضی شد؛ از صفحهٔ گزارش دوباره تلاش کنید.');
          return;
        }

        await publishStatus(payload, 'receiver-ready', 'اسکریپت بی‌سیم فعال است؛ کادر پیام را پیدا می‌کنم…');

        if (location.pathname !== BISIM_CHANNEL_PATH) {
          await publishStatus(payload, 'waiting-channel', 'در انتظار بازشدن نشانی کانال مقصد…');
          scheduleRetry();
          return;
        }

        let editor = findBisimComposer();
        if (!editor || !isBisimPageReady(editor)) {
          await publishStatus(payload, 'waiting-channel', 'در انتظار بازشدن کانال مقصد و کادر پیام بی‌سیم…');
          editor = await waitForBisimComposerReady(90_000);
          if (!editor) {
            pendingPayload = null;
            await GM_setValue(PENDING_REPORT_KEY, null);
            await publishStatus(payload, 'failed', 'کانال مقصد یا کادر پیام بی‌سیم تا ۹۰ ثانیه باز نشد.');
            return;
          }
        }

        if (isBisimEditMode(editor)) {
          pendingPayload = null;
          await GM_setValue(PENDING_REPORT_KEY, null);
          await publishStatus(payload, 'failed', 'حالت ویرایش پیام فعال است؛ ویرایش را لغو کنید و دوباره از کادر پیام کانال ارسال کنید.');
          return;
        }
        if ((editor.value || editor.textContent || '').trim()) {
          pendingPayload = null;
          await GM_setValue(PENDING_REPORT_KEY, null);
          await publishStatus(payload, 'failed', 'کادر پیام از قبل متن دارد؛ برای حفظ پیش‌نویس، گزارش ارسال نشد.');
          return;
        }

        pendingPayload = null;
        window.clearTimeout(retryTimer);
        await GM_setValue(PENDING_REPORT_KEY, null);
        editor.focus();
        attemptedPayloadIds.add(payload.id);
        if (editor.isContentEditable) {
          const clipboardData = new DataTransfer();
          clipboardData.setData('text/plain', payload.text);
          editor.dispatchEvent(new ClipboardEvent('paste', {
            clipboardData,
            bubbles: true,
            cancelable: true,
          }));
        } else {
          const prototype = editor instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(prototype, 'value').set.call(editor, payload.text);
          editor.dispatchEvent(new InputEvent('input', {
            bubbles: true,
            inputType: 'insertText',
            data: payload.text,
          }));
        }
        const sendButton = await waitForBisimSendButton(editor, 10_000);
        if (!editor.isConnected || isBisimEditMode(editor)) {
          throw new Error('حالت ویرایش پیام فعال شد؛ برای جلوگیری از تغییر پیام قبلی، گزارشی ارسال نشد.');
        }
        const editorText = normalizeBisimText(editor.value || editor.innerText || editor.textContent);
        const expectedText = normalizeBisimText(payload.text);
        if (editorText !== expectedText) {
          throw new Error('کادر پیام دقیقاً شامل متن گزارش نیست؛ برای جلوگیری از ارسال متن اضافه، ارسال انجام نشد.');
        }
        const previousRowCount = findBisimReportRows(payload.text).length;
        sendButton.click();
        await publishStatus(payload, 'sending', 'گزارش ثبت شده؛ در انتظار تأیید بی‌سیم هستم…');
        const delivery = await waitForBisimDelivery(editor, payload.text, previousRowCount, 60_000);
        if (delivery === 'sent') {
          await publishStatus(payload, 'sent', 'پیام در بی‌سیم ارسال شد؛ تب پس‌زمینه بسته می‌شود.');
        } else {
          const message = delivery === 'failed'
            ? 'بی‌سیم پیام را ارسال‌نشده اعلام کرد؛ اتصال را بررسی کنید و در صورت نیاز دوباره تلاش کنید.'
            : 'پاسخ قطعی از بی‌سیم دریافت نشد؛ برای جلوگیری از ارسال تکراری، تب باز می‌ماند تا وضعیت را بررسی کنید.';
          await publishStatus(payload, 'failed', message);
        }
      } catch (error) {
        console.error('[پنل آمار آلپارو] ارسال گزارش در بی‌سیم ناموفق بود:', error);
        pendingPayload = null;
        await GM_setValue(PENDING_REPORT_KEY, null);
        await publishStatus(payload, 'failed', error.message || 'ارسال گزارش در بی‌سیم ناموفق بود.');
      } finally {
        processing = false;
        if (retryPayloadAfterProcess) {
          retryPayloadAfterProcess = false;
          schedulePayloadPoll(500);
        }
      }
    }

    try {
      GM_addValueChangeListener(PENDING_REPORT_KEY, (_key, _oldValue, newValue) => {
        if (!newValue) {
          pendingPayload = null;
          window.clearTimeout(retryTimer);
          schedulePayloadPoll();
          return;
        }
        if (newValue.id !== workerId) return;
        window.clearTimeout(payloadPollTimer);
        pendingPayload = newValue;
        processPendingReport();
      });
    } catch (error) {
      console.error('[پنل آمار آلپارو] ثبت listener بی‌سیم ناموفق بود؛ polling ادامه دارد:', error);
    }

    schedulePayloadPoll(0);
    return true;
  }

  if (initializeBisimReceiver()) return;

  function getTehranDateTime(date) {
    const parts = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-latn', {
      timeZone: 'Asia/Tehran',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return {
      date: `${values.year}/${values.month}/${values.day}`,
      time: `${values.hour}:${values.minute}`,
    };
  }

  function translateRole(role) {
    const normalized = normalizeDigits(role).trim().toLowerCase();
    const roles = {
      sp: 'دیسپچ با رنک SP',
      spt: 'دیسپچ با رنک SPT',
      helper: 'هلپر',
      backup: 'هلپر بک آپ',
    };
    return roles[normalized] || cleanReportText(role) || notRecorded;
  }

  function getReportData() {
    const pagebar = document.querySelector('.sp-v8-pagebar-copy');
    const name = valueOrNotRecorded(cleanText(pagebar?.querySelector('h2')));
    const headerParts = cleanText(pagebar?.querySelector('p')).split('·').map(part => part.trim());
    const role = headerParts.length >= 2 ? headerParts[1] : '';
    const summary = Array.from(document.querySelectorAll('.sp-v8-card')).find(card =>
      cleanText(card.querySelector('.sp-v8-card-title')) === 'خلاصه گزارش',
    );
    const fields = new Map();

    summary?.querySelectorAll('table tr').forEach(row => {
      const cells = Array.from(row.children);
      for (let index = 0; index < cells.length; index += 1) {
        if (cells[index].tagName !== 'TH' || !cells[index + 1]) continue;
        fields.set(cleanText(cells[index]).toLowerCase(), cleanText(cells[index + 1]));
      }
    });

    const start = valueOrNotRecorded(fields.get('شروع'));
    const end = valueOrNotRecorded(fields.get('پایان'));
    const duty = valueOrNotRecorded(fields.get('on-duty') || fields.get('on duty'));
    const startDuty = duty.match(/^\s*([^→>]+?)\s*(?:→|->|>)\s*.+$/)?.[1]?.trim() || duty;
    const description = valueOrNotRecorded(fields.get('توضیحات'));
    const positiveItems = [];
    const improvementItems = [];
    document.querySelectorAll('.sp-v8-list-row').forEach(row => {
      const label = cleanText(row.querySelector('.sp-v8-list-main > strong'));
      const value = cleanReportText(cleanText(row.querySelector('.sp-v8-list-main > small')));
      if (!value || value === '-' || value === '—' || Array.from(value).length < 3) return;
      if (label === 'موارد مثبت') positiveItems.push(value);
      if (label === 'قابل اصلاح') improvementItems.push(value);
    });
    const reviewed = getTehranDateTime(reviewedAt);
    const startIsTime = /^\d{1,2}:\d{2}$/.test(normalizeDigits(start));
    const activityLine = end === notRecorded && startIsTime
      ? `شروع ${start}`
      : `⏱️ بازه فعالیت: ${start} - ${end}`;

    const reportLines = [
      `📋 گزارش فعالیت ${name} ${translateRole(role)}`,
      `📅 تاریخ و ساعت بررسی: ${reviewed.date} ${reviewed.time}`,
      activityLine,
      `📊 تعداد افراد On Duty در زمان شروع تایم: ${startDuty}`,
    ];
    if (description !== notRecorded) {
      reportLines.push(`📝 توضیحات سوپروایزر: ${description}`);
    }

    if (positiveItems.length || improvementItems.length) {
      reportLines.push('────────────────');
      if (positiveItems.length) {
        reportLines.push(`🌟 موارد مثبت: ${positiveItems.join('، ')}`);
      }
      if (positiveItems.length && improvementItems.length) {
        reportLines.push('────────────────');
      }
      if (improvementItems.length) {
        reportLines.push(`🛠️ قابل اصلاح: ${improvementItems.join('، ')}`);
      }
    }

    return reportLines.map(cleanReportText).join('\n');
  }

  function applyPosition(left, top) {
    if (!host) return;
    const maxLeft = Math.max(0, window.innerWidth - host.offsetWidth);
    const maxTop = Math.max(0, window.innerHeight - host.offsetHeight);
    host.style.left = `${Math.max(0, Math.min(left, maxLeft))}px`;
    host.style.top = `${Math.max(0, Math.min(top, maxTop))}px`;
    host.style.right = 'auto';
    host.style.bottom = 'auto';
  }

  function savePosition() {
    if (!host) return;
    const rect = host.getBoundingClientRect();
    try {
      localStorage.setItem(POSITION_KEY, JSON.stringify({ left: rect.left, top: rect.top }));
    } catch (error) {
      console.warn('[پنل آمار آلپارو] ذخیره موقعیت پنل ممکن نشد:', error);
    }
  }

  function setCollapsed(collapsed) {
    const panel = shadow?.querySelector('#panel');
    const toggle = shadow?.querySelector('#toggle');
    if (!panel || !toggle) return;
    panel.classList.toggle('collapsed', collapsed);
    toggle.textContent = collapsed ? '+' : '−';
    toggle.setAttribute('aria-label', collapsed ? 'باز کردن پنل' : 'کوچک کردن پنل');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    try {
      localStorage.setItem(COLLAPSED_KEY, String(collapsed));
    } catch (error) {
      console.warn('[پنل آمار آلپارو] ذخیره وضعیت پنل ممکن نشد:', error);
    }
    if (!collapsed) {
      window.requestAnimationFrame(() => {
        const rect = host.getBoundingClientRect();
        applyPosition(rect.left, rect.top);
      });
    }
  }

  async function copyReport() {
    const report = shadow.querySelector('#report').textContent;
    const status = shadow.querySelector('#status');
    try {
      await navigator.clipboard.writeText(report);
      status.textContent = 'گزارش کپی شد.';
    } catch (error) {
      console.warn('[پنل آمار آلپارو] کپی گزارش ناموفق بود:', error);
      status.textContent = 'کپی خودکار انجام نشد؛ متن گزارش را دستی انتخاب کنید.';
    }
  }

  let activeSendId = '';
  let sendTimeoutId = 0;
  let receiverHandshakeTimeoutId = 0;
  let resultPollTimerId = 0;
  let receiverResponded = false;
  let reportSentToBisim = false;
  let sendButton = null;
  let bisimTabHandle = null;

  function scheduleBisimResultPoll(delay = 1_000) {
    window.clearTimeout(resultPollTimerId);
    if (!activeSendId) return;
    resultPollTimerId = window.setTimeout(pollBisimResult, delay);
  }

  async function pollBisimResult() {
    resultPollTimerId = 0;
    const requestId = activeSendId;
    if (!requestId) return;
    try {
      const result = await GM_getValue(REPORT_RESULT_KEY, null);
      if (activeSendId !== requestId) return;
      handleBisimResult(result);
    } catch (error) {
      console.warn('[پنل آمار آلپارو] بررسی نتیجهٔ بی‌سیم ناموفق بود:', error);
    }
    if (activeSendId === requestId) scheduleBisimResultPoll();
  }

  async function sendReportToBisim() {
    if (reportSentToBisim || activeSendId) return;
    const report = shadow.querySelector('#report').textContent;
    const status = shadow.querySelector('#status');
    activeSendId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    receiverResponded = false;
    window.clearTimeout(receiverHandshakeTimeoutId);
    sendButton.disabled = true;
    status.textContent = 'در حال بازکردن کانال بی‌سیم؛ اگر لازم بود وارد حساب شوید…';

    try {
      const workerUrl = new URL(BISIM_URL);
      workerUrl.searchParams.set(BISIM_WORKER_PARAM, activeSendId);
      bisimTabHandle = GM_openInTab(workerUrl.href, {
        active: false,
        insert: true,
        setParent: true,
      });
      if (!bisimTabHandle || typeof bisimTabHandle.close !== 'function') {
        throw new Error('بازکردن تب پس‌زمینهٔ بی‌سیم ناموفق بود؛ Tampermonkey را به‌روز و دوباره تلاش کنید.');
      }
      await GM_setValue(PENDING_REPORT_KEY, {
        id: activeSendId,
        text: report,
        createdAt: Date.now(),
      });
      scheduleBisimResultPoll();
      const requestId = activeSendId;
      receiverHandshakeTimeoutId = window.setTimeout(() => {
        if (activeSendId !== requestId || receiverResponded) return;
        status.textContent = 'تب بی‌سیم باز شد، اما اسکریپت Tampermonkey در آن پاسخ نداد؛ فعال‌بودن userscript روی bisim.gg و مجوز اجرای سایت را بررسی کنید.';
      }, 20_000);
      sendTimeoutId = window.setTimeout(() => {
        if (!activeSendId) return;
        status.textContent = 'هنوز نتیجه‌ای از بی‌سیم دریافت نشده؛ اگر ورود لازم است، به تب پس‌زمینهٔ بی‌سیم بروید.';
        GM_setValue(PENDING_REPORT_KEY, null).catch(error => {
          console.warn('[پنل آمار آلپارو] پاک‌کردن درخواست منقضی‌شده ناموفق بود:', error);
        });
        activeSendId = '';
        window.clearTimeout(receiverHandshakeTimeoutId);
        window.clearTimeout(resultPollTimerId);
        sendButton.disabled = false;
      }, 900_000);
    } catch (error) {
      console.error('[پنل آمار آلپارو] شروع ارسال به بی‌سیم ناموفق بود:', error);
      status.textContent = error.message || 'شروع ارسال گزارش در بی‌سیم ناموفق بود.';
      activeSendId = '';
      window.clearTimeout(receiverHandshakeTimeoutId);
      window.clearTimeout(resultPollTimerId);
      sendButton.disabled = false;
    }
  }

  function handleBisimResult(result) {
    if (!result || result.id !== activeSendId) return;
    shadow.querySelector('#status').textContent = result.message;
    receiverResponded = true;
    window.clearTimeout(receiverHandshakeTimeoutId);
    if (result.state !== 'sent' && result.state !== 'failed') return;

    window.clearTimeout(sendTimeoutId);
    window.clearTimeout(resultPollTimerId);
    if (result.state === 'sent') {
      reportSentToBisim = true;
      sendButton.textContent = 'ارسال شد به بیسیم';
      sendButton.disabled = true;
      if (bisimTabHandle) {
        const tabToClose = bisimTabHandle;
        bisimTabHandle = null;
        window.setTimeout(() => {
          try {
            tabToClose.close();
          } catch (error) {
            console.warn('[پنل آمار آلپارو] بستن تب پس‌زمینهٔ بی‌سیم ناموفق بود:', error);
          }
        }, 1500);
      }
    } else {
      sendButton.textContent = 'ارسال به بی‌سیم';
      sendButton.disabled = false;
    }
    activeSendId = '';
  }

  function createPanel() {
    if (host || !DETAIL_PATH.test(location.pathname)) return;
    host = document.createElement('aside');
    host.id = PANEL_ID;
    host.setAttribute('aria-label', 'پنل آمار آلپارو');
    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          position: fixed;
          z-index: 2147483647;
          left: 16px;
          bottom: 16px;
          color: #e8faff;
          font: 12px Tahoma, Arial, sans-serif;
          direction: rtl;
        }
        * { box-sizing: border-box; }
        #panel {
          width: min(390px, calc(100vw - 32px));
          max-height: min(78vh, 680px);
          overflow: hidden;
          border: 1px solid rgba(75, 239, 255, .55);
          border-radius: 15px;
          background: linear-gradient(150deg, rgba(10, 23, 39, .98), rgba(11, 12, 31, .98));
          box-shadow: 0 0 13px rgba(34, 228, 255, .22), 0 0 36px rgba(135, 57, 255, .17), 0 18px 50px #000b;
          backdrop-filter: blur(14px);
        }
        #header {
          min-height: 48px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          padding: 8px 11px;
          border-bottom: 1px solid rgba(75, 239, 255, .2);
          background: linear-gradient(100deg, rgba(8, 63, 83, .72), rgba(49, 25, 82, .58));
          cursor: grab;
          touch-action: none;
        }
        #header:active { cursor: grabbing; }
        #brand { min-width: 0; }
        #brand small { display: block; color: #73eaff; font-size: 9px; letter-spacing: 1px; }
        #brand strong { display: block; margin-top: 2px; color: #f0fbff; font-size: 13px; }
        button {
          color: #dffbff;
          font: inherit;
          border: 1px solid rgba(91, 231, 255, .38);
          border-radius: 8px;
          background: rgba(15, 42, 63, .85);
          cursor: pointer;
        }
        button:hover { border-color: #8af3ff; box-shadow: 0 0 12px rgba(75, 239, 255, .25); }
        #toggle { width: 30px; height: 30px; padding: 0; font-size: 17px; }
        #content { padding: 10px; }
        #report {
          max-height: min(56vh, 500px);
          overflow: auto;
          margin: 0;
          padding: 10px;
          border: 1px solid rgba(133, 100, 255, .28);
          border-radius: 10px;
          background: rgba(3, 10, 22, .72);
          color: #e3f5ff;
          font: 11px/1.95 Tahoma, Arial, sans-serif;
          white-space: pre-wrap;
          overflow-wrap: anywhere;
          user-select: text;
        }
        #actions { display: flex; gap: 8px; margin-top: 9px; }
        #actions button { flex: 1; padding: 8px 10px; font-weight: 700; }
        #copy { color: #07131e; border: 0; background: linear-gradient(100deg, #70f4ff, #b79aff); }
        #send { color: #251900; border: 0; background: linear-gradient(100deg, #ffe45c, #f7bd28); }
        #actions button:disabled { opacity: .6; cursor: wait; }
        #status { min-height: 18px; margin: 7px 2px 0; color: #95dbe7; font-size: 10px; }
        .collapsed { width: min(230px, calc(100vw - 32px)) !important; }
        .collapsed #content { display: none; }
        @media (max-width: 480px) { :host { left: 8px; bottom: 8px; } }
      </style>
      <section id="panel" aria-label="گزارش فعالیت سوپروایزر">
        <header id="header">
          <div id="brand"><small>ALPARO STATS</small><strong>پنل آمار آلپارو</strong></div>
          <button id="toggle" type="button" aria-label="کوچک کردن پنل" aria-expanded="true">−</button>
        </header>
        <div id="content">
          <pre id="report"></pre>
          <div id="actions">
            <button id="copy" type="button">کپی گزارش</button>
            <button id="send" type="button">ارسال به بی‌سیم</button>
          </div>
          <div id="status" role="status" aria-live="polite"></div>
        </div>
      </section>`;

    document.documentElement.append(host);
    shadow.querySelector('#report').textContent = getReportData();
    shadow.querySelector('#toggle').addEventListener('click', () => {
      setCollapsed(!shadow.querySelector('#panel').classList.contains('collapsed'));
    });
    shadow.querySelector('#copy').addEventListener('click', copyReport);
    sendButton = shadow.querySelector('#send');
    sendButton.addEventListener('click', sendReportToBisim);
    GM_addValueChangeListener(REPORT_RESULT_KEY, (_key, _oldValue, result) => {
      handleBisimResult(result);
    });
    shadow.querySelector('#header').addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target.closest('button')) return;
      event.preventDefault();
      const rect = host.getBoundingClientRect();
      drag = { pointerId: event.pointerId, offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top };
      shadow.querySelector('#header').setPointerCapture(event.pointerId);
    });
    shadow.querySelector('#header').addEventListener('pointermove', event => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      applyPosition(event.clientX - drag.offsetX, event.clientY - drag.offsetY);
    });
    shadow.querySelector('#header').addEventListener('pointerup', event => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      drag = null;
      savePosition();
    });
    shadow.querySelector('#header').addEventListener('pointercancel', () => { drag = null; });

    try {
      const savedPosition = JSON.parse(localStorage.getItem(POSITION_KEY) || 'null');
      if (Number.isFinite(savedPosition?.left) && Number.isFinite(savedPosition?.top)) {
        applyPosition(savedPosition.left, savedPosition.top);
      }
      setCollapsed(localStorage.getItem(COLLAPSED_KEY) === 'true');
    } catch (error) {
      console.warn('[پنل آمار آلپارو] بازیابی تنظیمات پنل ناموفق بود:', error);
    }
    window.addEventListener('resize', () => {
      const rect = host.getBoundingClientRect();
      applyPosition(rect.left, rect.top);
    });
  }

  function refreshPanel() {
    if (location.pathname !== observedPath) {
      observedPath = location.pathname;
      reviewedAt = new Date();
    }
    if (!DETAIL_PATH.test(location.pathname)) {
      host?.remove();
      host = null;
      shadow = null;
      return;
    }
    if (!host) createPanel();
    const reportNode = shadow?.querySelector('#report');
    if (reportNode && document.querySelector('.sp-v8-pagebar-copy')) {
      reportNode.textContent = getReportData();
    }
  }

  function initializeReportPanel() {
    let refreshTimer = 0;
    const observer = new MutationObserver(() => {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(refreshPanel, 150);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('popstate', refreshPanel);
    document.addEventListener('turbo:load', refreshPanel);
    refreshPanel();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeReportPanel, { once: true });
  } else {
    initializeReportPanel();
  }
})();
