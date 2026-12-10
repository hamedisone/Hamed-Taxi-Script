// ==UserScript==
// @name         پنل آمار آلپارو
// @namespace    https://transportationdepartment.ir/
// @version      1.0.5
// @description  ساخت گزارش فعالیت سوپروایزر از جزئیات گزارش SP
// @match        https://transportationdepartment.ir/divisions/sp/reports/*
// @match        https://web.bale.ai/chat*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// ==/UserScript==

(() => {
  'use strict';

  const PANEL_ID = 'alparo-sp-report-panel';
  const POSITION_KEY = 'alparo-sp-report-panel-position-v1';
  const COLLAPSED_KEY = 'alparo-sp-report-panel-collapsed-v1';
  const PENDING_REPORT_KEY = 'alparo-sp-report-bale-pending-v1';
  const REPORT_RESULT_KEY = 'alparo-sp-report-bale-result-v1';
  const BALE_URL = 'https://web.bale.ai/chat?uid=6131962392';
  const BALE_WINDOW_NAME = 'alparo-supervisor-report-bale-chat';
  const DETAIL_PATH = /^\/divisions\/sp\/reports\/\d+\/?$/;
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
  const cleanText = node => (node?.textContent || '').replace(/\s+/g, ' ').trim();
  const cleanReportText = value => String(value || '').replace(/#/g, '').replace(/\s+/g, ' ').trim();
  const notRecorded = 'تا لحظه بررسی ثبت نشده بود';
  const valueOrNotRecorded = value => {
    const text = cleanReportText(value);
    return !text || text === '-' || text === '—' ? notRecorded : text;
  };

  function waitForElement(selector, timeoutMs) {
    return new Promise((resolve, reject) => {
      const find = () => document.querySelector(selector);
      const existing = find();
      if (existing) {
        resolve(existing);
        return;
      }

      const observer = new MutationObserver(() => {
        const element = find();
        if (!element) return;
        window.clearTimeout(timeoutId);
        observer.disconnect();
        resolve(element);
      });
      const timeoutId = window.setTimeout(() => {
        observer.disconnect();
        reject(new Error(`زمان انتظار برای ${selector} تمام شد.`));
      }, timeoutMs);
      observer.observe(document.documentElement, { childList: true, subtree: true });
    });
  }

  function waitForVisibleElement(selector, timeoutMs) {
    return new Promise((resolve, reject) => {
      const find = () => Array.from(document.querySelectorAll(selector))
        .find(element => element.getClientRects().length > 0);
      const existing = find();
      if (existing) {
        resolve(existing);
        return;
      }

      const observer = new MutationObserver(() => {
        const element = find();
        if (!element) return;
        window.clearTimeout(timeoutId);
        observer.disconnect();
        resolve(element);
      });
      const timeoutId = window.setTimeout(() => {
        observer.disconnect();
        reject(new Error(`دکمهٔ آمادهٔ ${selector} پیدا نشد.`));
      }, timeoutMs);
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    });
  }

  function initializeBaleReceiver() {
    const isTargetChat = location.origin === 'https://web.bale.ai' &&
      location.pathname === '/chat' &&
      new URLSearchParams(location.search).get('uid') === '6131962392';
    if (!isTargetChat) return false;

    window.name = BALE_WINDOW_NAME;
    let activeReportId = '';

    async function receiveReport(payload) {
      if (!payload || typeof payload.id !== 'string' || typeof payload.text !== 'string') return;
      if (window.name !== BALE_WINDOW_NAME || document.visibilityState !== 'visible') return;
      if (activeReportId === payload.id) return;
      activeReportId = payload.id;

      try {
        const latest = await GM_getValue(PENDING_REPORT_KEY, null);
        if (!latest || latest.id !== payload.id) return;
        await GM_setValue(PENDING_REPORT_KEY, null);
        if (!Number.isFinite(payload.createdAt) || Date.now() - payload.createdAt > 120_000) {
          throw new Error('درخواست ارسال منقضی شده است؛ از صفحهٔ گزارش دوباره ارسال را بزنید.');
        }

        const editor = await waitForElement('#editable-message-text[contenteditable="true"]', 45_000);
        if (editor.textContent.trim()) {
          throw new Error('کادر پیام از قبل متن دارد؛ برای جلوگیری از پاک‌شدن پیش‌نویس، گزارش ارسال نشد.');
        }

        editor.focus();
        editor.textContent = payload.text;
        editor.dispatchEvent(new InputEvent('input', {
          bubbles: true,
          inputType: 'insertText',
          data: payload.text,
        }));

        const visibleSendButton = await waitForVisibleElement('[aria-label="send-button"]', 10_000);
        if (visibleSendButton.getAttribute('aria-disabled') === 'true' ||
          visibleSendButton.getAttribute('disabled') !== null) {
          throw new Error('دکمهٔ ارسال در گفت‌وگو آماده نیست؛ متن گزارش در کادر پیام باقی ماند.');
        }

        visibleSendButton.click();
        await GM_setValue(REPORT_RESULT_KEY, {
          id: payload.id,
          success: true,
          message: 'دکمهٔ ارسال در Bale فشرده شد؛ ثبت پیام را در گفت‌وگو بررسی کنید.',
        });
      } catch (error) {
        console.error('[پنل آمار آلپارو] ارسال گزارش در Bale ناموفق بود:', error);
        await GM_setValue(REPORT_RESULT_KEY, {
          id: payload.id,
          success: false,
          message: error.message || 'ارسال گزارش در Bale ناموفق بود.',
        });
      } finally {
        activeReportId = '';
      }
    }

    GM_addValueChangeListener(PENDING_REPORT_KEY, (_key, _oldValue, newValue) => {
      receiveReport(newValue);
    });

    let startupChecks = 0;
    const startupCheckTimer = window.setInterval(async () => {
      startupChecks += 1;
      if (startupChecks >= 20) window.clearInterval(startupCheckTimer);
      if (document.visibilityState !== 'visible') return;
      const pending = await GM_getValue(PENDING_REPORT_KEY, null);
      if (pending) receiveReport(pending);
    }, 750);
    return true;
  }

  if (initializeBaleReceiver()) return;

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

    const reportLines = [
      `📋 گزارش فعالیت ${name} ${translateRole(role)}`,
      `📅 تاریخ و ساعت بررسی: ${reviewed.date} ${reviewed.time}`,
      `⏱️ بازه فعالیت: ${start} - ${end}`,
      `📊 تعداد افراد On Duty در زمان شروع تایم: ${startDuty}`,
      `📝 توضیحات سوپروایزر: ${description}`,
    ];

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
  let sendButton = null;

  async function sendReportToBale() {
    const report = shadow.querySelector('#report').textContent;
    const status = shadow.querySelector('#status');
    activeSendId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    sendButton.disabled = true;
    status.textContent = 'در حال بازکردن گفت‌وگوی Bale و آماده‌سازی ارسال…';

    try {
      const baleTab = window.open(BALE_URL, BALE_WINDOW_NAME);
      if (!baleTab) {
        throw new Error('بازکردن تب Bale مسدود شد؛ اجازهٔ بازشدن پنجرهٔ جدید را بدهید و دوباره تلاش کنید.');
      }
      baleTab.focus();
      await GM_setValue(PENDING_REPORT_KEY, {
        id: activeSendId,
        text: report,
        createdAt: Date.now(),
      });
      sendTimeoutId = window.setTimeout(() => {
        if (!activeSendId) return;
        status.textContent = 'هنوز نتیجهٔ ارسال از Bale دریافت نشده؛ وضعیت گفت‌وگو را بررسی کنید.';
        activeSendId = '';
        sendButton.disabled = false;
      }, 50_000);
    } catch (error) {
      console.error('[پنل آمار آلپارو] شروع ارسال به Bale ناموفق بود:', error);
      status.textContent = error.message || 'شروع ارسال گزارش در Bale ناموفق بود.';
      activeSendId = '';
      sendButton.disabled = false;
    }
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
        #send { color: #082018; border: 0; background: linear-gradient(100deg, #78f0bb, #8ee8ff); }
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
            <button id="send" type="button">ارسال گزارش</button>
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
    sendButton.addEventListener('click', sendReportToBale);
    GM_addValueChangeListener(REPORT_RESULT_KEY, (_key, _oldValue, result) => {
      if (!result || result.id !== activeSendId) return;
      window.clearTimeout(sendTimeoutId);
      shadow.querySelector('#status').textContent = result.message;
      activeSendId = '';
      sendButton.disabled = false;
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

  let refreshTimer = 0;
  const observer = new MutationObserver(() => {
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(refreshPanel, 150);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('popstate', refreshPanel);
  document.addEventListener('turbo:load', refreshPanel);
  refreshPanel();
})();
